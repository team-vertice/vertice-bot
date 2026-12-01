// Published video: the YouTube video of the track on air, encoded by `ffmpeg`.
//
// The audio and video of a track are separate DASH streams. When the card
// button is on, this opens the video stream through a local `Range` proxy,
// lets `ffmpeg` seek to the current playback second and encode VP8 in real
// time, and packetizes those frames straight into a werift track. The SDK's
// `VideoSource` is bypassed on purpose: it encodes every I420 frame as a WebP
// keyframe in JavaScript, which cannot sustain 1080p at 30 fps — real VP8
// inter-frame compression is what keeps CPU and bandwidth sane.
import { spawn, type ChildProcessByStdio } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import {
  MediaStreamTrack,
  RTCRtpCodecParameters,
  Vp8Packetizer,
} from "werift";
import { createRangeProxy, type RangeProxy } from "./range-proxy.ts";

/** VP8 RTP payload type; the same `werift` uses in the SDK's offer. */
const PAYLOAD_TYPE = 96;
/** Video RTP clock. */
const CLOCK_RATE = 90_000;
/** Max RTP payload, leaving room for the descriptor. */
const MAX_PAYLOAD = 1200;
/** Restart the decoder when the picture falls this far behind the audio. */
const MAX_DRIFT = 2;
/** Do not restart more often than this (ms), or a slow host loops forever. */
const RESTART_COOLDOWN = 2000;
/** Encoded frames allowed to wait before `ffmpeg` is held back. */
const MAX_PENDING = 60;
/** How often the player is checked (ms). */
const WATCH_MS = 500;
/** A pause shorter than this resumes without a new seek (ms). */
const PAUSE_GRACE = 400;
/** Re-send the end card this often so late joiners see it (ms). */
const END_REPEAT_MS = 5000;
/** Bold font for the card title; the Docker image installs DejaVu. */
const BOLD_FONT = existsSync(
  "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
)
  ? "fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
  : "font=Sans";

/** What the pump needs to know about the player at each check. */
export interface VideoState {
  /** Id of the track on air (`null` = nothing playing). */
  id: string | null;
  /** How many seconds of that track are already playing. */
  position: number;
  /** Paused: the picture holds the last frame and the clock stops. */
  paused: boolean;
}

export interface VideoOptions {
  /** Opens the video stream of one track (video-only URL) at the wanted height. */
  open: (id: string, height: number) => Promise<{ url: string }>;
  /** Current player state, read on every check. */
  state: () => VideoState;
  /** Frame width in pixels (even). Defaults to 1920. */
  width?: number;
  /** Frame height in pixels (even). Defaults to 1080. */
  height?: number;
  /** Frames per second. Defaults to 30. */
  fps?: number;
  /** Target bitrate in kbit/s. Defaults to 3000. */
  bitrate?: number;
  /** libvpx speed/quality trade-off (0–16; higher is lighter). Defaults to 12. */
  cpuUsed?: number;
  /** ffmpeg/libvpx threads. Defaults to 4. */
  threads?: number;
  /**
   * Image shown when the queue ends (while the video is on). It is encoded to
   * a single VP8 keyframe; a custom file can replace the bundled card.
   */
  endImage?: string;
  /** Replaces the end card title (rendered over the base image). */
  endTitle?: string;
  /** Replaces the end card subtitle. */
  endSubtitle?: string;
  /** The stream could not be opened (track private, no video…). */
  onFail?: (error: Error) => void;
  log?: (line: string) => void;
}

/** Publishes VP8 frames as RTP on the `video[0]` m-line. */
class Vp8VideoSource {
  readonly #track: MediaStreamTrack;
  readonly #packetizer: Vp8Packetizer;
  #timestamp = 0;
  #last = 0;

  constructor() {
    const ssrc = (Math.random() * 0xffffffff) >>> 0;
    this.#track = new MediaStreamTrack({
      kind: "video",
      ssrc,
      codec: new RTCRtpCodecParameters({
        payloadType: PAYLOAD_TYPE,
        mimeType: "video/VP8",
        clockRate: CLOCK_RATE,
      }),
    });
    this.#packetizer = new Vp8Packetizer({
      maxPayloadSize: MAX_PAYLOAD,
      payloadType: PAYLOAD_TYPE,
      ssrc,
    });
  }

  /** The track `Voice.publish` puts on `video[0]`. */
  createTrack(): unknown {
    return this.#track;
  }

  /** Sends one complete VP8 frame (key or inter). */
  write(frame: Buffer): void {
    const now = performance.now();
    if (this.#last > 0) {
      // Wall clock keeps a variable frame rate on a sane timeline; the clamp
      // stops a restart/stall from producing a huge timestamp jump.
      const elapsed = Math.min(now - this.#last, 1000);
      this.#timestamp =
        (this.#timestamp + Math.max(1, Math.round(elapsed * 90))) >>> 0;
    }
    this.#last = now;
    for (const packet of this.#packetizer.packetize(frame, this.#timestamp))
      this.#track.writeRtp(packet);
  }

  /** Stops the track. */
  stop(): void {
    this.#track.stop();
  }
}

/**
 * Pumps the current track's video into the voice mesh.
 *
 * @example
 * ```ts
 * const video = new VideoBroadcaster({
 *   open: (id) => youtube.videoUrl(id, "1080p"),
 *   state: () => ({ id: player.current?.id ?? null, position: player.position, paused: player.state === "paused" }),
 * });
 * video.start();
 * await voice.publish(video.track);
 * ```
 */
export class VideoBroadcaster {
  readonly #open: VideoOptions["open"];
  readonly #state: VideoOptions["state"];
  readonly #onFail: (error: Error) => void;
  readonly #log: (line: string) => void;
  #width: number;
  #height: number;
  readonly #fps: number;
  readonly #bitrate: number;
  readonly #cpuUsed: number;
  readonly #threads: number;

  readonly #source = new Vp8VideoSource();
  #track: unknown = null;
  #enabled = false;
  #id: string | null = null;
  #generation = 0;
  /** Media second where the current `ffmpeg` started. */
  #from = 0;
  /** Frames already written to the track since #from. */
  #sent = 0;
  /** Encoded frames waiting for their 1/fps slot. */
  #pending: Buffer[] = [];
  #clock: ReturnType<typeof setInterval> | null = null;
  #pausedAt = 0;
  #child: ChildProcessByStdio<null, Readable, Readable> | null = null;
  #proxy: RangeProxy | null = null;
  #ivf = false;
  #started = false;
  #partial: Buffer = Buffer.alloc(0);
  #watch: ReturnType<typeof setInterval> | null = null;
  #lastRestart = 0;
  readonly #endImage: string | null;
  readonly #endTitle: string | null;
  readonly #endSubtitle: string | null;
  #endFrame: Buffer | null = null;
  #endKey: string | null = null;
  #endShown = false;
  #ending = false;
  #endAt = 0;
  #endFailed = false;

  /**
   * @param options Stream opener, player state, size, rate, bitrate and encoder tuning.
   * @throws {Error} When the size, fps, bitrate or thread count is not positive,
   *   or when `cpuUsed` is outside 0–16.
   */
  constructor({
    open,
    state,
    width = 1280,
    height = 720,
    fps = 30,
    bitrate = 3000,
    cpuUsed = 12,
    threads = 4,
    endImage,
    endTitle,
    endSubtitle,
    onFail,
    log,
  }: VideoOptions) {
    if (width <= 0 || height <= 0 || fps <= 0 || bitrate <= 0)
      throw new Error("Video width, height, fps and bitrate must be positive.");
    if (cpuUsed < 0 || cpuUsed > 16)
      throw new Error("Video cpuUsed must be between 0 and 16.");
    if (threads <= 0) throw new Error("Video threads must be positive.");
    // I420 needs even dimensions.
    this.#width = width % 2 === 0 ? width : width + 1;
    this.#height = height % 2 === 0 ? height : height + 1;
    this.#fps = fps;
    this.#bitrate = bitrate;
    this.#cpuUsed = cpuUsed;
    this.#threads = threads;
    this.#open = open;
    this.#state = state;
    this.#endImage = endImage ?? null;
    this.#endTitle = endTitle ?? null;
    this.#endSubtitle = endSubtitle ?? null;
    this.#onFail = onFail ?? (() => {});
    this.#log = log ?? (() => {});
  }

  /** The video track to publish on `video[0]`. */
  get track(): unknown {
    this.#track ??= this.#source.createTrack();
    return this.#track;
  }

  /** Whether the pump is running (the track may be on air or not). */
  get running(): boolean {
    return this.#enabled;
  }

  /** Frames written since the current (re)start; diagnostics only. */
  get sent(): number {
    return this.#sent;
  }

  /** Whether the "broadcast ended" card is the current picture. */
  get endCard(): boolean {
    return this.#endShown;
  }

  /**
   * Changes the published size. With the pump running, it re-seeks and starts
   * a new encoder at the current position; otherwise the next start uses it.
   */
  setSize(width: number, height: number): void {
    const w = width % 2 === 0 ? width : width + 1;
    const h = height % 2 === 0 ? height : height + 1;
    if (w === this.#width && h === this.#height) return;
    this.#width = w;
    this.#height = h;
    this.#endFrame = null;
    this.#endKey = null;
    this.#endShown = false;
    this.#endFailed = false;
    if (this.#enabled && this.#id)
      this.#restart(this.#id, this.#state().position, true);
    else if (this.#enabled) void this.#showEnd(true);
  }

  /** Starts following the player. Safe to call more than once. */
  start(): void {
    if (this.#enabled) return;
    this.#enabled = true;
    this.#watch = setInterval(() => this.#sync(), WATCH_MS);
    this.#watch.unref?.();
    this.#sync();
  }

  /** Stops the pump and releases `ffmpeg` and the proxy. */
  stop(): void {
    this.#enabled = false;
    if (this.#watch) {
      clearInterval(this.#watch);
      this.#watch = null;
    }
    this.#kill();
    this.#id = null;
    // A later start (or a new viewer) must see the end card immediately.
    this.#endShown = false;
    this.#endAt = 0;
  }

  /** Follows track changes, pause and (large) drift. */
  #sync(): void {
    if (!this.#enabled) return;
    const state = this.#state();
    if (!state.id) {
      // Nothing on air: stop decoding and show the end card instead of
      // freezing the last music frame.
      if (this.#id) this.#kill();
      this.#id = null;
      void this.#showEnd();
      return;
    }
    if (state.id !== this.#id) {
      this.#restart(state.id, state.position, true);
      return;
    }
    if (state.paused) {
      this.#setPaused(true);
      this.#pausedAt ||= Date.now();
      return;
    }
    if (this.#pausedAt) {
      // Resuming after a real pause: seek again instead of draining the frames
      // `ffmpeg` buffered while the output was held back (that burst would
      // arrive with collapsed timestamps).
      const held = Date.now() - this.#pausedAt;
      this.#pausedAt = 0;
      if (held >= PAUSE_GRACE) {
        this.#restart(state.id, state.position, true);
        return;
      }
    }
    this.#setPaused(false);
    if (this.#sent === 0) return; // still opening or seeking
    const picture = this.#from + this.#sent / this.#fps;
    const lag = state.position - picture;
    if (lag > MAX_DRIFT) this.#restart(state.id, state.position);
  }

  /** Kills the current pipeline and starts a new one from `at` seconds. */
  #restart(id: string, at: number, force = false): void {
    if (!force && Date.now() - this.#lastRestart < RESTART_COOLDOWN) return;
    this.#lastRestart = Date.now();
    this.#kill();
    this.#id = id;
    this.#from = Math.max(0, at);
    this.#sent = 0;
    this.#endShown = false;
    this.#endAt = 0;
    this.#endFailed = false;
    void this.#spawn(id);
  }

  /**
   * Puts the end card on air as one VP8 keyframe. The encoded frame is cached
   * per size and repeated every few seconds, so someone joining later still
   * sees it.
   */
  async #showEnd(force = false): Promise<void> {
    if (!this.#enabled) return;
    if (!this.#endImage) {
      this.#endFailed = true;
      this.#log("no end card image configured");
      return;
    }
    if (this.#endFailed || this.#ending) return;
    if (this.#endShown && !force && Date.now() - this.#endAt < END_REPEAT_MS)
      return;
    this.#ending = true;
    try {
      const key = `${this.#width}x${this.#height}`;
      if (!this.#endFrame || this.#endKey !== key) {
        this.#endFrame = await encodeStill(
          this.#endImage,
          this.#width,
          this.#height,
          this.#endTitle
            ? { title: this.#endTitle, subtitle: this.#endSubtitle ?? "" }
            : undefined,
        );
        this.#endKey = key;
      }
      if (!this.#enabled) return;
      this.#source.write(this.#endFrame);
      this.#endShown = true;
      this.#endAt = Date.now();
    } catch (error) {
      this.#endFailed = true;
      this.#log(`could not show the end card: ${messageOf(error)}`);
      this.#onFail(error instanceof Error ? error : new Error(String(error)));
    } finally {
      this.#ending = false;
    }
  }

  /** Opens the stream, starts the proxy and launches `ffmpeg`. */
  async #spawn(id: string): Promise<void> {
    const generation = this.#generation;
    let opened: { url: string };
    try {
      opened = await this.#open(id, this.#height);
    } catch (error) {
      this.#log(`could not open the video of ${id}: ${messageOf(error)}`);
      this.#onFail(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    if (generation !== this.#generation || !this.#enabled) return;

    const proxy = await createRangeProxy(opened.url);
    if (generation !== this.#generation || !this.#enabled) {
      proxy.close();
      return;
    }
    this.#proxy = proxy;

    const child = spawn(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        // Read at the stream's own rate so the decoder does not run ahead of
        // the player clock.
        "-re",
        "-ss",
        this.#from.toFixed(3),
        "-i",
        proxy.url,
        "-an",
        "-vf",
        `scale=${this.#width}:${this.#height}:force_original_aspect_ratio=decrease:flags=fast_bilinear,` +
          `pad=${this.#width}:${this.#height}:(ow-iw)/2:(oh-ih)/2`,
        "-c:v",
        "libvpx",
        "-deadline",
        "realtime",
        "-cpu-used",
        String(this.#cpuUsed),
        "-row-mt",
        "1",
        "-threads",
        String(this.#threads),
        "-b:v",
        `${this.#bitrate}k`,
        "-maxrate",
        `${this.#bitrate}k`,
        "-bufsize",
        `${this.#bitrate * 2}k`,
        "-g",
        String(Math.max(1, Math.round(this.#fps * 2))),
        "-keyint_min",
        String(Math.max(1, Math.round(this.#fps))),
        "-auto-alt-ref",
        "0",
        "-lag-in-frames",
        "0",
        "-rc_lookahead",
        "0",
        "-error-resilient",
        "1",
        "-pix_fmt",
        "yuv420p",
        "-r",
        String(this.#fps),
        "-f",
        "ivf",
        "pipe:1",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    this.#child = child;
    this.#log(
      `decoding ${id} from ${this.#from.toFixed(1)}s at ` +
        `${this.#width}x${this.#height}@${this.#fps} ` +
        `(${this.#bitrate} kbit/s, cpu-used ${this.#cpuUsed}, ${this.#threads} thread(s))`,
    );

    let errorOutput = "";
    child.stderr.on("data", (data: Buffer) => {
      errorOutput = `${errorOutput}${data.toString()}`.slice(-1024);
    });
    child.stdout.on("data", (chunk: Buffer) => {
      if (generation === this.#generation) this.#onData(chunk);
    });
    child.on("error", (error) => {
      if (generation === this.#generation)
        this.#log(`ffmpeg failed: ${messageOf(error)}`);
    });
    child.on("close", (code) => {
      if (generation !== this.#generation) return;
      this.#stopClock();
      this.#child = null;
      if (code !== 0 && code !== null)
        this.#log(
          `ffmpeg exited with ${code}: ${errorOutput.trim() || "no output"}`,
        );
      // The stream ended before the track did: keep the last frame on screen.
      this.#proxy?.close();
      this.#proxy = null;
    });
    this.#startClock();
  }

  /** Parses the IVF stream and sends each complete VP8 frame. */
  #onData(chunk: Buffer): void {
    this.#partial =
      this.#partial.length > 0
        ? Buffer.concat([this.#partial, chunk])
        : chunk;

    if (!this.#ivf) {
      if (this.#partial.length < 32) return;
      if (this.#partial.toString("ascii", 0, 4) !== "DKIF") {
        this.#log("ffmpeg did not return an IVF stream");
        this.#partial = Buffer.alloc(0);
        return;
      }
      const width = this.#partial.readUInt16LE(12);
      const height = this.#partial.readUInt16LE(14);
      this.#log(`ffmpeg encoding ${width}x${height}`);
      this.#partial = this.#partial.subarray(32);
      this.#ivf = true;
    }

    while (this.#partial.length >= 12) {
      const size = this.#partial.readUInt32LE(0);
      if (size <= 0 || size > 8 * 1024 * 1024) {
        this.#log(`invalid IVF frame size: ${size}`);
        this.#partial = Buffer.alloc(0);
        break;
      }
      if (this.#partial.length < 12 + size) break;
      const frame = this.#partial.subarray(12, 12 + size);
      this.#partial = this.#partial.subarray(12 + size);
      // A P-frame depends on the previous pictures: when joining mid-GOP,
      // wait for the first keyframe.
      if (!this.#started) {
        if (!isKeyframe(frame)) continue;
        this.#started = true;
      }
      this.#pending.push(Buffer.from(frame));
      if (this.#pending.length >= MAX_PENDING) {
        this.#child?.stdout.pause();
        break;
      }
    }
  }

  /** Pauses or resumes the `ffmpeg` output without losing the picture. */
  #setPaused(paused: boolean): void {
    const stdout = this.#child?.stdout;
    if (!stdout) return;
    if (paused) stdout.pause();
    else if (this.#pending.length < MAX_PENDING) stdout.resume();
  }

  /** Starts the 1/fps pump that sends the encoded frames. */
  #startClock(): void {
    if (this.#clock) return;
    this.#clock = setInterval(() => this.#tick(), 1000 / this.#fps);
    this.#clock.unref?.();
  }

  #stopClock(): void {
    if (!this.#clock) return;
    clearInterval(this.#clock);
    this.#clock = null;
  }

  /** Sends one frame per slot, keeping RTP timestamps evenly spaced. */
  #tick(): void {
    if (!this.#enabled || this.#pausedAt) return;
    const state = this.#state();
    if (!state.id || state.id !== this.#id || state.paused) return;
    const frame = this.#pending.shift();
    if (!frame) return;
    try {
      this.#source.write(frame);
      this.#sent += 1;
    } catch (error) {
      this.#log(`could not send a video frame: ${messageOf(error)}`);
    }
    if (this.#pending.length < MAX_PENDING / 2) this.#child?.stdout.resume();
  }

  /** Stops the stream, the process, the proxy and clears the parser state. */
  #kill(): void {
    this.#generation += 1;
    this.#stopClock();
    this.#proxy?.close();
    this.#proxy = null;
    if (this.#child) {
      this.#child.stdout.destroy();
      this.#child.kill("SIGKILL");
      this.#child = null;
    }
    this.#pending = [];
    this.#partial = Buffer.alloc(0);
    this.#ivf = false;
    this.#started = false;
    this.#sent = 0;
    this.#pausedAt = 0;
  }
}

/** VP8 keyframe bit (P=0 in the uncompressed data chunk). */
const isKeyframe = (frame: Buffer): boolean =>
  ((frame[0] ?? 1) & 0x01) === 0;

/**
 * Encodes one still image as a single VP8 keyframe at `width`x`height`.
 *
 * With `text`, the bundled card is normalised to 1920x1080, the original
 * title/subtitle area is covered with the panel colour and the custom text is
 * drawn on top (needs a fontconfig font; the Docker image installs DejaVu).
 * When drawing is not possible, it falls back to the image as it is.
 *
 * @param image Local path to the image.
 * @param width Published width (even).
 * @param height Published height (even).
 * @param text Optional title/subtitle to draw over the card.
 * @returns The VP8 frame payload.
 */
function encodeStill(
  image: string,
  width: number,
  height: number,
  text?: { title: string; subtitle: string },
): Promise<Buffer> {
  const dir = text ? mkdtempSync(join(tmpdir(), "vertice-end-")) : null;
  const titleFile = dir ? join(dir, "title.txt") : "";
  const subtitleFile = dir ? join(dir, "subtitle.txt") : "";
  if (text) {
    writeFileSync(titleFile, text.title);
    writeFileSync(subtitleFile, text.subtitle);
  }

  const filter: string[] = [];
  if (text) {
    // The bundled card is 1920x1080: normalise it, cover the baked text and
    // draw the custom one in the same panel.
    const titleSize = Math.max(
      36,
      Math.min(88, Math.floor(1200 / Math.max(8, text.title.length * 0.56))),
    );
    const subtitleSize = Math.max(
      24,
      Math.min(40, Math.floor(1100 / Math.max(10, text.subtitle.length * 0.52))),
    );
    filter.push(
      "scale=1920:1080:force_original_aspect_ratio=decrease",
      "pad=1920:1080:(ow-iw)/2:(oh-ih)/2",
      "drawbox=x=340:y=440:w=1240:h=250:color=0x121824:t=fill",
      `drawtext=textfile=${titleFile}:expansion=none:${BOLD_FONT}:fontcolor=0xf4f7fc:fontsize=${titleSize}:x=(w-text_w)/2:y=462`,
      `drawtext=textfile=${subtitleFile}:expansion=none:font=Sans:fontcolor=0x96a2b6:fontsize=${subtitleSize}:x=(w-text_w)/2:y=600`,
    );
  }
  filter.push(
    `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`,
  );

  const cleanup = () => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  };

  return new Promise((resolve, reject) => {
    const child = spawn(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        image,
        "-frames:v",
        "1",
        "-vf",
        filter.join(","),
        "-c:v",
        "libvpx",
        "-deadline",
        "realtime",
        "-cpu-used",
        "8",
        "-b:v",
        "2000k",
        "-pix_fmt",
        "yuv420p",
        "-f",
        "ivf",
        "pipe:1",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const chunks: Buffer[] = [];
    let errorOutput = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      cleanup();
      reject(new Error("the end card took too long to encode"));
    }, 10_000);
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on("data", (data: Buffer) => {
      errorOutput = `${errorOutput}${data.toString()}`.slice(-1024);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      cleanup();
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        cleanup();
        if (text) {
          // No font/drawtext on this host: keep the image as it is.
          void encodeStill(image, width, height).then(resolve, reject);
          return;
        }
        reject(new Error(errorOutput.trim() || `ffmpeg exited with ${code}`));
        return;
      }
      const frame = firstIvfFrame(Buffer.concat(chunks));
      cleanup();
      if (!frame) {
        reject(new Error("the end card produced no frame"));
        return;
      }
      resolve(frame);
    });
  });
}

/** First frame payload of an IVF stream (`null` when incomplete). */
function firstIvfFrame(data: Buffer): Buffer | null {
  if (data.length < 44 || data.toString("ascii", 0, 4) !== "DKIF") return null;
  const size = data.readUInt32LE(32);
  if (size <= 0 || data.length < 44 + size) return null;
  return data.subarray(44, 44 + size);
}

/** Turns any thrown value into a printable message. */
const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
