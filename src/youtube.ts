// YouTube as the bot's audio source.
import { t } from "./i18n.ts";
import "./locales/pt.ts";
import "./locales/en.ts";
import "./locales/es.ts";
//
// `youtubei.js` resolves the link (video or playlist) and delivers audio as a
// stream; `ffmpeg` converts it to PCM 48 kHz mono - what the audio source of
// the werift transport accepts (10 ms blocks of 480 samples).
import { spawn } from "node:child_process";
import { pipeline, Readable } from "node:stream";
import { Innertube, Log, YTNodes } from "youtubei.js";

// The youtubei.js parser warns - and dumps the whole JSON - of blocks the bot
// never uses (show Billboard, for example). Only a real error goes to the log.
Log.setLevel(Log.Level.ERROR);

export interface Track {
  /** The `v=` of the link. */
  id: string;
  title: string;
  author: string;
  /** In seconds; `null` when YouTube does not report (live, for example). */
  duration: number | null;
}

export interface Resolved {
  /** `search` = the request was not a link: the bot searched and took the first. */
  kind: "video" | "playlist" | "search";
  /** Name of the video, playlist, or the searched term, for the chat reply. */
  title: string;
  tracks: Track[];
}

const SAMPLE_RATE = 48_000;
/**
 * The Vision Pro app delivers the direct audio URL and the CDN delivers the
 * whole file with `Range`. The `WEB` client (default) returns no formats with
 * a URL - YouTube now requires a PO token - and `IOS`/`ANDROID_VR` only serve
 * the first ~2 MB: asking for the rest returns 403.
 */
const CLIENT = "VISIONOS" as const;
/** Large playlist: the bot takes the first page and stops here. */
const MAX_PLAYLIST = 50;
/** Preferred video quality when the card asks for picture. */
const VIDEO_QUALITY = "1080p";
/** The CDN returns 403 on open `Range`; in 1 MB blocks it delivers everything. */
const DOWNLOAD_CHUNK = 1024 * 1024;

/**
 * Accepts `watch?v=`, `youtu.be/…`, `shorts/…`, `live/…`, `embed/…`, `list=`,
 * and a standalone video id too.
 *
 * A `watch?v=…&list=…` link returns both: it is a video **inside** a playlist
 * (usually the YouTube mix/radio), and `resolve` prefers the video so a single
 * song does not pull the whole mix into the queue.
 */
export function extract(link: string): { video?: string; playlist?: string } {
  const text = link.trim();
  if (!text) return {};
  const url = text.startsWith("http") ? new URL(text) : null;
  const list = url?.searchParams.get("list");
  const withList = (video: string): { video: string; playlist?: string } =>
    list ? { video, playlist: list } : { video };
  if (url) {
    const fromRoute = /^\/(?:shorts|live|embed)\/([\w-]{11})/.exec(
      url.pathname,
    )?.[1];
    if (fromRoute) return withList(fromRoute);
    const fromParam = url.searchParams.get("v");
    if (fromParam) return withList(fromParam);
    if (url.hostname.endsWith("youtu.be")) {
      const id = url.pathname.slice(1, 12);
      if (id) return withList(id);
    }
    if (list) return { playlist: list };
    return {};
  }
  if (/^[\w-]{11}$/.test(text)) return { video: text };
  return {};
}

export interface YouTubeOptions {
  log?: (line: string) => void;
}

export class YouTube {
  readonly #log: (line: string) => void;
  #client: Innertube | null = null;

  constructor({ log }: YouTubeOptions = {}) {
    this.#log = log ?? (() => {});
  }

  /** The Innertube client is expensive to create: one per process, on demand. */
  async #yt(): Promise<Innertube> {
    if (!this.#client) {
      this.#client = await Innertube.create();
      this.#log("client ready");
    }
    return this.#client;
  }

  /**
   * Link, id or search term. Free-text takes the first video result
   * (live ones are skipped - no duration and no end).
   */
  async resolve(input: string): Promise<Resolved> {
    const request = input.trim();
    const { video, playlist } = extract(request);
    // A video inside a playlist (`watch?v=…&list=…`) plays only the video;
    // the whole playlist is used when the link has no video.
    if (video) {
      if (request.startsWith("http"))
        return {
          kind: "video",
          title: video,
          tracks: [await this.#thisVideo(video)],
        };
      // An 11-character term looks like a video id: if it does not open, it is
      // a search term.
      try {
        return {
          kind: "video",
          title: video,
          tracks: [await this.#thisVideo(video)],
        };
      } catch {
        /* follows to the search */
      }
    }
    if (playlist) return this.#playlist(playlist);
    return {
      kind: "search",
      title: request,
      tracks: await this.#thisSearch(request),
    };
  }

  async #playlist(playlist: string): Promise<Resolved> {
    const yt = await this.#yt();
    const page = await yt.getPlaylist(playlist);
    const tracks: Track[] = [];
    for (const item of page.items ?? []) {
      const track = this.#playlistTrack(item);
      if (track) tracks.push(track);
      if (tracks.length >= MAX_PLAYLIST) break;
    }
    if (!tracks.length) throw new Error(t("youtube.playlist_empty"));
    return {
      kind: "playlist",
      title: page.info?.title?.toString() ?? playlist,
      tracks,
    };
  }

  /**
   * A playlist item arrives as `LockupView` (the new layout, with the data in
   * the metadata) or as the older `PlaylistVideo`. Anything else - headers,
   * unavailable videos - is skipped.
   */
  #playlistTrack(item: unknown): Track | null {
    if (item instanceof YTNodes.LockupView) {
      if (item.content_type !== "VIDEO" && item.content_type !== "SHORT")
        return null;
      const id = item.content_id;
      if (!id) return null;
      const author =
        item.metadata?.metadata?.metadata_rows[0]?.metadata_parts?.[0]?.text?.toString() ??
        "";
      return {
        id,
        title: item.metadata?.title?.toString() || id,
        author,
        duration: item.duration?.seconds ?? null,
      };
    }
    if (item instanceof YTNodes.PlaylistVideo) {
      if (!item.is_playable) return null;
      return {
        id: item.id,
        title: item.title.toString(),
        author: item.author?.name ?? "",
        duration: item.duration?.seconds ?? null,
      };
    }
    return null;
  }

  async #thisVideo(id: string): Promise<Track> {
    const yt = await this.#yt();
    const video = await yt.getBasicInfo(id);
    if (!video) throw new Error(t("youtube.not_found", { id }));
    return {
      id,
      title: video.basic_info.title ?? "",
      author: video.basic_info.author ?? "",
      duration: video.basic_info.duration ?? null,
    };
  }

  async #thisSearch(term: string): Promise<Track[]> {
    const yt = await this.#yt();
    const page = await yt.search(term);
    const video = page.results.find(
      (item): item is YTNodes.Video =>
        item instanceof YTNodes.Video &&
        !item.is_live &&
        Boolean(item.video_id),
    );
    if (!video) throw new Error(t("youtube.no_results", { term }));
    // Only the first video result: a free-text search is a single request,
    // not the whole result page (which would flood the queue with versions
    // of the same song).
    return [
      {
        id: video.video_id,
        title: video.title.toString(),
        author: video.author?.name ?? "",
        duration: video.duration?.seconds ?? null,
      },
    ];
  }

  /**
   * Opens one track's audio as PCM 48 kHz mono. ffmpeg receives the bytes
   * from YouTube via `stdin` and returns PCM; the download goes in 1 MB
   * chunks, and the `stdin` pressure (paused when nobody consumes the PCM)
   * throttles the download.
   */
  async open(
    id: string,
    onFail?: (error: Error) => void,
  ): Promise<{ pcm: Readable; stop: () => void }> {
    const yt = await this.#yt();
    const format = await yt.getStreamingData(id, {
      type: "audio",
      quality: "best",
      client: CLIENT,
    });
    const url = format.url;
    if (!url) throw new Error("YouTube did not release audio for this track");
    const total = format.content_length ?? 0;

    const ffmpeg = spawn(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        "pipe:0",
        "-vn",
        "-ac",
        "1",
        "-ar",
        String(SAMPLE_RATE),
        "-f",
        "s16le",
        "pipe:1",
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );

    let errorOutput = "";
    let stopped = false;

    ffmpeg.stderr.on("data", (data: Buffer) => {
      errorOutput = `${errorOutput}${data.toString()}`.slice(-2048);
    });
    ffmpeg.on("error", (error) => {
      if (!stopped) onFail?.(error);
    });
    ffmpeg.on("close", (code) => {
      if (!stopped && code !== 0 && code !== null)
        onFail?.(
          new Error(
            errorOutput.trim() || t("youtube.ffmpeg_error", { code: code }),
          ),
        );
    });

    const stop = () => {
      stopped = true;
      ffmpeg.kill();
    };

    pipeline(
      Readable.from(this.#chunks(url, total, () => stopped)),
      ffmpeg.stdin,
      (error) => {
        if (error && !stopped) onFail?.(error);
      },
    );

    return { pcm: ffmpeg.stdout, stop };
  }

  /**
   * Resolves one track's video stream (video-only DASH format).
   *
   * `video.ts` runs this through a local `Range` proxy and lets `ffmpeg` seek
   * and encode VP8; returning the URL keeps the download out of this class.
   * `quality` should match the published picture (`1080p`, `720p`…).
   */
  async openVideo(
    id: string,
    quality: string = VIDEO_QUALITY,
  ): Promise<{ url: string }> {
    const yt = await this.#yt();
    let format;
    try {
      format = await yt.getStreamingData(id, {
        type: "video",
        quality,
        client: CLIENT,
      });
    } catch {
      // Not every video offers the preferred quality; let YouTube pick.
      format = await yt.getStreamingData(id, {
        type: "video",
        client: CLIENT,
      });
    }
    const url = format.url;
    if (!url) throw new Error(t("youtube.video_unavailable"));
    return { url };
  }

  /** Audio in 1 MB chunks: open `Range` makes the CDN refuse. */
  async *#chunks(
    url: string,
    total: number,
    cancelled: () => boolean,
  ): AsyncGenerator<Uint8Array> {
    let start = 0;
    while (!cancelled() && (total === 0 || start < total)) {
      const end =
        total > 0
          ? Math.min(start + DOWNLOAD_CHUNK, total) - 1
          : start + DOWNLOAD_CHUNK - 1;
      const response = await fetch(url, {
        headers: { range: `bytes=${start}-${end}` },
      });
      if (!response.ok || !response.body)
        throw new Error(`YouTube refused audio (HTTP ${response.status})`);
      let received = 0;
      for await (const chunk of response.body) {
        received += chunk.length;
        yield chunk;
      }
      if (!received) return;
      start += received;
    }
  }
}
