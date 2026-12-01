// Minimal HTTP `Range` proxy in front of the YouTube CDN.
//
// `ffmpeg` expects an open-ended `Range: bytes=N-` to stream until the end of
// the resource, but the CDN refuses those and only serves bounded windows. This
// proxy keeps the client connection open and chains 1 MB windows upstream, so
// `ffmpeg` sees a normal seekable HTTP source while every CDN request stays
// bounded. That is what makes a mid-track `-ss` cheap.
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

/** Bytes fetched per upstream request. */
const WINDOW = 1024 * 1024;
/** Give up on a stalled upstream request after this long. */
const TIMEOUT_MS = 30_000;

export interface RangeProxy {
  /** URL to hand to `ffmpeg`. */
  url: string;
  /** Stops the local server. */
  close: () => void;
}

/**
 * Starts a loopback-only proxy for `target`.
 *
 * @param target CDN URL of the video stream.
 * @returns The local URL and a closer.
 */
export async function createRangeProxy(target: string): Promise<RangeProxy> {
  const server = createServer((request, response) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405).end();
      return;
    }
    void forward(target, request, response).catch(() => {
      if (!response.headersSent) response.writeHead(502);
      response.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/video`,
    close: () => {
      server.closeAllConnections?.();
      server.close();
    },
  };
}

/** Forwards one request, keeping open ranges continuous. */
async function forward(
  target: string,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const range = parseRange(request.headers.range);
  let from = range?.start ?? 0;
  let end = range?.end ?? null;

  if (range?.suffix != null) {
    const total = await totalSize(target);
    if (total == null) {
      response.writeHead(416, { "content-range": "bytes */*" }).end();
      return;
    }
    from = Math.max(0, total - range.suffix);
    end = total - 1;
  }

  const controller = new AbortController();
  request.on("close", () => controller.abort());

  if (end != null) {
    const upstream = await get(target, from, end, controller);
    sendHead(response, upstream, from, end);
    if (request.method === "HEAD") {
      response.end();
      return;
    }
    await pipe(upstream, response);
    response.end();
    return;
  }

  // Open-ended: chain bounded windows on the same response until the client
  // goes away or the resource ends.
  let offset = from;
  let total: number | null = null;
  let sentHead = false;
  while (!controller.signal.aborted) {
    const last = offset + WINDOW - 1;
    const upstream = await get(target, offset, last, controller);
    if (upstream.status !== 206) {
      if (!sentHead) {
        response.writeHead(upstream.status, {
          "accept-ranges": "bytes",
          "content-type":
            upstream.headers.get("content-type") ?? "application/octet-stream",
        });
        sentHead = true;
      }
      await pipe(upstream, response);
      response.end();
      return;
    }

    const contentRange = upstream.headers.get("content-range");
    total = parseContentRange(contentRange)?.total ?? total;
    if (!sentHead) {
      response.writeHead(206, {
        "accept-ranges": "bytes",
        "content-type":
          upstream.headers.get("content-type") ?? "application/octet-stream",
        ...(total != null
          ? { "content-range": `bytes ${from}-${total - 1}/${total}` }
          : {}),
      });
      sentHead = true;
    }

    const received = await pipe(upstream, response);
    if (received === 0) break;
    offset += received;
    if (total != null && offset >= total) break;
  }
  response.end();
}

/** Fetches one bounded window. */
async function get(
  target: string,
  from: number,
  end: number,
  parent: AbortController,
): Promise<Response> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  parent.signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(target, {
      headers: { range: `bytes=${from}-${end}` },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
    parent.signal.removeEventListener("abort", abort);
  }
}

/** Forwards the status/headers of a bounded response. */
function sendHead(
  response: ServerResponse,
  upstream: Response,
  from: number,
  end: number,
): void {
  const headers: Record<string, string> = {
    "accept-ranges": "bytes",
    "content-type":
      upstream.headers.get("content-type") ?? "application/octet-stream",
  };
  const contentRange = upstream.headers.get("content-range");
  if (contentRange) headers["content-range"] = contentRange;
  else headers["content-range"] = `bytes ${from}-${end}/*`;
  const length = upstream.headers.get("content-length");
  if (length) headers["content-length"] = length;
  response.writeHead(upstream.status === 206 ? 206 : 200, headers);
}

/** Writes the body with backpressure; returns how many bytes went out. */
async function pipe(
  upstream: Response,
  response: ServerResponse,
): Promise<number> {
  if (!upstream.body) return 0;
  let bytes = 0;
  try {
    for await (const chunk of upstream.body) {
      if (response.destroyed) break;
      bytes += chunk.length;
      if (!response.write(chunk)) {
        await new Promise<void>((resolve) => {
          const done = () => {
            response.off("drain", done);
            response.off("close", done);
            resolve();
          };
          response.once("drain", done);
          response.once("close", done);
        });
      }
    }
  } catch {
    // Client closed or the window timed out: stop quietly.
  }
  return bytes;
}

interface ParsedRange {
  start?: number;
  end?: number;
  /** `bytes=-N`: the last N bytes. */
  suffix?: number;
}

/** Parses `bytes=start-end`, `bytes=start-` and `bytes=-suffix`. */
function parseRange(value: string | undefined): ParsedRange | null {
  if (!value) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!match) return null;
  const [, rawFrom = "", rawTo = ""] = match;
  if (!rawFrom && !rawTo) return null;
  if (!rawFrom) return { suffix: Number(rawTo) };
  return { start: Number(rawFrom), ...(rawTo ? { end: Number(rawTo) } : {}) };
}

/** Reads `start`, `end` and `total` from a `Content-Range` header. */
function parseContentRange(
  value: string | null,
): { start: number; end: number; total: number } | null {
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/.exec(value ?? "");
  if (!match) return null;
  return {
    start: Number(match[1]),
    end: Number(match[2]),
    total: Number(match[3]),
  };
}

/** Total size of the resource, read from a one-byte ranged request. */
async function totalSize(target: string): Promise<number | null> {
  try {
    const reply = await fetch(target, {
      headers: { range: "bytes=0-0" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const total = parseContentRange(reply.headers.get("content-range"))?.total;
    await reply.body?.cancel();
    return total ?? null;
  } catch {
    return null;
  }
}
