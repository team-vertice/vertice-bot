// Who sends audio to the bot track: queue, pause and the 10 ms rhythm.
//
// The transport source (the werift audio source) only accepts blocks of 480
// samples at 48 kHz. The clock drives the rhythm (`setInterval(10)` drifts ~0.7%);
// while there is no audio - loading, paused or an empty queue playing the
// current silence - the track keeps receiving frames, so the connection never
// goes silent.
import type { Readable } from "node:stream";
import type { Track } from "./youtube.ts";

interface FrameData {
  samples: Int16Array;
  sampleRate: number;
  bitsPerSample: number;
  channelCount: number;
  numberOfFrames: number;
}

interface SourceWithData {
  onData(data: FrameData): void;
}

interface AudioSource {
  createTrack(): unknown;
}

/** What the player needs from YouTube: open a track's audio. */
export interface TrackSource {
  open(
    id: string,
    onFail?: (error: Error) => void,
  ): Promise<{ pcm: Readable; stop: () => void }>;
}

const SAMPLE_RATE = 48_000;
const SAMPLES_PER_FRAME = 480;
const BYTES_PER_FRAME = SAMPLES_PER_FRAME * 2;
const MS_PER_FRAME = 10;
/** 100 ms of slack: above this, `pause()` holds ffmpeg (and the download). */
const BUFFER_LIMIT = BYTES_PER_FRAME * 10;
/** Ceilings so a stall does not become a burst of stale audio. */
const MAX_FRAMES_PER_TICK = 10;
const MAX_FRAME_LAG = 100;

const SILENCE = Buffer.alloc(BYTES_PER_FRAME);

export type PlayerState = "stopped" | "loading" | "playing" | "paused";

export interface PlayerOptions {
  /** The transport source: the same one that created the published voice track. */
  source: AudioSource;
  youtube: TrackSource;
  log?: (line: string) => void;
  /** A track actually started playing (after its stream opened). */
  onTrack?: (track: Track) => void;
  /** A track failed (private, removed, no audio…): the queue keeps going. */
  onFail?: (track: Track, error: Error) => void;
  /** The queue ran out. */
  onEmpty?: () => void;
}

export class Player {
  readonly #source: SourceWithData;
  readonly #youtube: TrackSource;
  readonly #log: (line: string) => void;
  readonly #onTrack: (track: Track) => void;
  readonly #onFail: (track: Track, error: Error) => void;
  readonly #onEmpty: () => void;

  #queue: Track[] = [];
  #current: Track | null = null;
  #pcm: Readable | null = null;
  #stopPcm: (() => void) | null = null;
  #pending = Buffer.alloc(0);
  #ended = false;
  /** Bytes of the current track already sent (for the published video clock). */
  #played = 0;
  #paused = false;
  #loading = false;
  #timer: ReturnType<typeof setInterval> | null = null;
  #start = 0;
  #frames = 0;
  /** Invalidates in-flight loads when the track changes or the player stops. */
  #generation = 0;
  /** Repeat mode: off, track (repeats the current one), queue (repeats the queue). */
  #loop: "off" | "track" | "queue" = "off";
  /** History of the current round for loop queue. */
  #roundHistory: Track[] = [];

  constructor({
    source,
    youtube,
    log,
    onTrack,
    onFail,
    onEmpty,
  }: PlayerOptions) {
    this.#source = source as AudioSource & SourceWithData;
    this.#youtube = youtube;
    this.#log = log ?? (() => {});
    this.#onTrack = onTrack ?? (() => {});
    this.#onFail = onFail ?? (() => {});
    this.#onEmpty = onEmpty ?? (() => {});
  }

  get state(): PlayerState {
    if (!this.#current) return "stopped";
    if (this.#paused) return "paused";
    if (this.#loading) return "loading";
    return "playing";
  }

  get current(): Track | null {
    return this.#current;
  }

  /** What comes after the current one (the current one is not here). */
  get upcoming(): readonly Track[] {
    return [...this.#queue];
  }

  /**
   * How many seconds of the current track are already on air.
   *
   * It counts only audio sent (silence during pauses does not move it), so it
   * is the position the video must follow — including when it is turned on in
   * the middle of a track.
   */
  get position(): number {
    return this.#played / (SAMPLE_RATE * 2);
  }

  /** Current repeat mode. */
  get loop(): "off" | "track" | "queue" {
    return this.#loop;
  }

  /** Sets the repeat mode. */
  setLoop(mode: "off" | "track" | "queue"): void {
    this.#loop = mode;
    if (mode === "off") this.#roundHistory = [];
  }

  /** Skips to the next track (or stops, if there is none). */
  skip(): void {
    if (!this.#current) return;
    this.#generation += 1;
    this.#closeTrack();
    const previous = this.#current;
    this.#current = null;
    this.#loading = false;
    this.#paused = false;
    if (this.#loop === "queue" && previous) {
      this.#roundHistory.push(previous);
    }
    void this.#next();
  }

  /** Shuffles the queue (Fisher-Yates). */
  shuffle(): void {
    for (let i = this.#queue.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.#queue[i], this.#queue[j]] = [this.#queue[j]!, this.#queue[i]!];
    }
  }

  /**
   * Puts tracks at the end of the queue; if nothing is playing, starts now.
   * Returns how many tracks were actually added: the current one and the ones
   * already queued are skipped, so `!play` cannot pile up the same song.
   */
  enqueue(tracks: readonly Track[]): number {
    if (!tracks.length) return 0;
    const known = new Set(this.#queue.map((track) => track.id));
    if (this.#current) known.add(this.#current.id);
    const fresh: Track[] = [];
    for (const track of tracks) {
      if (known.has(track.id)) continue;
      known.add(track.id);
      fresh.push(track);
    }
    if (!fresh.length) return 0;
    if (!this.#current && !this.#loading) this.#roundHistory = [];
    this.#queue.push(...fresh);
    if (!this.#current && !this.#loading) void this.#next();
    return fresh.length;
  }

  /** `true` if there was something to pause. */
  pause(): boolean {
    const state = this.state;
    if (state !== "playing" && state !== "loading") return false;
    this.#paused = true;
    this.#log(`paused: ${this.#current?.title ?? "?"}`);
    return true;
  }

  /** `true` if it was paused. */
  resume(): boolean {
    if (this.state !== "paused") return false;
    this.#paused = false;
    this.#log(`resuming: ${this.#current?.title ?? "?"}`);
    return true;
  }

  /** Stops the current track and clears the queue. */
  stop(): void {
    this.#generation += 1;
    this.#closeTrack();
    this.#queue = [];
    this.#current = null;
    this.#paused = false;
    this.#loading = false;
    this.#roundHistory = [];
    this.#stopClock();
  }

  #closeTrack(): void {
    this.#stopPcm?.();
    this.#stopPcm = null;
    this.#pcm = null;
    this.#pending = Buffer.alloc(0);
    this.#ended = false;
    this.#played = 0;
  }

  async #next(): Promise<void> {
    // loop track: replay the current one, even when other tracks are queued.
    if (this.#loop === "track" && this.#current) {
      this.#queue.unshift(this.#current);
    }
    const track = this.#queue.shift();
    if (!track) {
      // loop queue: restart the round
      if (this.#loop === "queue" && this.#roundHistory.length > 0) {
        // include the track that just played, then clear it so the recursive
        // call does not add it to the history a second time
        if (this.#current) this.#roundHistory.push(this.#current);
        this.#current = null;
        this.#queue.push(...this.#roundHistory);
        this.#roundHistory = [];
        return this.#next();
      }
      this.#closeTrack();
      this.#current = null;
      this.#stopClock();
      this.#onEmpty();
      return;
    }
    // keep the previous one in history for loop queue
    if (this.#loop === "queue" && this.#current) {
      this.#roundHistory.push(this.#current);
    }
    const generation = (this.#generation += 1);
    this.#closeTrack();
    this.#current = track;
    this.#loading = true;
    this.#paused = false;
    this.#startClock();
    this.#log(`loading: ${track.title}`);
    try {
      const { pcm, stop } = await this.#youtube.open(track.id, (error) => {
        if (generation === this.#generation) this.#onFail(track, error);
      });
      if (generation !== this.#generation) {
        stop();
        return;
      }
      this.#pcm = pcm;
      this.#stopPcm = stop;
      pcm.on("data", (data: Buffer) => {
        this.#pending = Buffer.concat([this.#pending, data]);
        if (this.#pending.length >= BUFFER_LIMIT) pcm.pause();
      });
      pcm.on("close", () => {
        if (generation === this.#generation) this.#ended = true;
      });
      this.#loading = false;
      this.#log(`playing: ${track.title}`);
    } catch (error) {
      if (generation !== this.#generation) return;
      this.#loading = false;
      this.#onFail(track, error as Error);
      this.#current = null;
      void this.#next();
      return;
    }
    try {
      this.#onTrack(track);
    } catch (error) {
      this.#log(
        `track announcement failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  #startClock(): void {
    if (this.#timer) return;
    this.#start = performance.now();
    this.#frames = 0;
    this.#timer = setInterval(() => this.#tick(), MS_PER_FRAME);
    this.#timer.unref?.();
  }

  #stopClock(): void {
    if (!this.#timer) return;
    clearInterval(this.#timer);
    this.#timer = null;
  }

  #tick(): void {
    const target = Math.floor((performance.now() - this.#start) / MS_PER_FRAME) + 1;
    if (target - this.#frames > MAX_FRAME_LAG) this.#frames = target - 1;
    const count = Math.min(target - this.#frames, MAX_FRAMES_PER_TICK);
    for (let i = 0; i < count; i += 1) {
      this.#sendFrame();
      this.#frames += 1;
    }
  }

  /** A 10 ms frame: from the track buffer or silence (paused/empty queue). */
  #sendFrame(): void {
    let frame = SILENCE;
    if (!this.#paused && this.#pending.length >= BYTES_PER_FRAME) {
      frame = this.#pending.subarray(0, BYTES_PER_FRAME);
      this.#pending = this.#pending.subarray(BYTES_PER_FRAME);
      this.#played += BYTES_PER_FRAME;
    } else if (!this.#paused && this.#ended && this.#pending.length > 0) {
      // Last incomplete piece: pad with silence instead of discarding it.
      frame = Buffer.alloc(BYTES_PER_FRAME);
      this.#pending.copy(frame);
      this.#played += this.#pending.length;
      this.#pending = Buffer.alloc(0);
    }

    const samples = new Int16Array(SAMPLES_PER_FRAME);
    for (let i = 0; i < SAMPLES_PER_FRAME; i += 1) {
      samples[i] = frame.readInt16LE(i * 2);
    }
    this.#source.onData({
      samples,
      sampleRate: SAMPLE_RATE,
      bitsPerSample: 16,
      channelCount: 1,
      numberOfFrames: SAMPLES_PER_FRAME,
    });

    if (this.#pcm?.isPaused() && this.#pending.length < BUFFER_LIMIT / 2) {
      this.#pcm.resume();
    }
    // Track ended (ffmpeg closed and the buffer ran dry): move to the next one.
    if (!this.#paused && this.#ended && this.#pending.length === 0 && !this.#loading) {
      void this.#next();
    }
  }
}
