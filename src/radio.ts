// Vértice radio: plays YouTube audio in a voice room.
//
//   npm start
//
// Commands (in any text channel the bot can hear):
//   !play <link|term> [room]  enters voice and plays the video, the playlist - or the first search result by the name
//                              (live ones are skipped - no duration and no end)
//   !pause               pauses what is playing
//   !resume              resumes from where it stopped
//   !playlist            shows what is playing and what is next
//   !queue               alias for playlist
//   !next / !skip        skips to the next track
//   !shuffle             shuffles the queue
//   !loop [off|track|queue] sets repeat mode
//   !preview             shows the next track to play
//   !video [480|720|1080] turns the YouTube video on/off, or changes its size
//   !enter [room]       enters the voice room without playing anything
//   !stop                stops playback and clears the queue (stays in voice)
//   !leave                leaves voice and clears the queue
//   !help                 lists available commands
//
// Voice room order:
//   1. the room the command asked for (`!play <link> room`)
//   2. the voice room the **caller** is in (`message.callerVoice`, a snapshot of
//      the event)
//   3. the room the bot already is in
//   4. `VERTICE_CHANNEL` (legacy `VERTICE_CANAL`)
//   5. the voice room with the same code/name as the source text channel
//      (`!play` in `#musica` -> `MUSICA`)
//   If nothing decides, it enters unlocked rooms until it finds one with
//   **people**.
//
// `@bot` works in any channel, including ones with a prefix
// (`@maiconbot play <link>`). The command prefix is the channel's, set in
// the panel: with `/` there, it becomes `/play.`
//
// `.env` variables (model: `.env.example`); `VERTICE_CHANNEL` (legacy
// `VERTICE_CANAL`) is optional and works as the default room.
//
// The voice card also carries seven buttons (pause/resume, next, shuffle,
// video, loop, stop, leave) announced with `bot.buttons`; clicks arrive in
// `interaction.created` and run the same actions as the text commands.
import "./env.ts";
import { lang, t } from "./i18n.ts";
import "./locales/pt.ts";
import "./locales/en.ts";
import "./locales/es.ts";
import {
  Bot,
  Voice,
  createWeriftTransport,
  type BotButton,
  type VoiceEntry,
} from "@openvertice/bot-sdk";

import { availableParallelism } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { commandIn, stripMention, splitPlay } from "./commands.ts";
import {
  findRoom,
  chooseRoom,
  listRooms,
  looksLikeRoomCode,
  candidateRooms,
  roomsToScan,
  hasWildcard,
  type VoiceRoom,
} from "./rooms.ts";
import { Player } from "./player.ts";
import { YouTube } from "./youtube.ts";
import { VideoBroadcaster } from "./video.ts";

const token = process.env.VERTICE_BOT_TOKEN;
if (!token) {
  console.error(t("token.missing"));
  process.exit(1);
}

/** Default room, when the command asks for none and the text channel does not match. */
const FIXED_CHANNEL =
  process.env.VERTICE_CHANNEL?.trim() ||
  process.env.VERTICE_CANAL?.trim() ||
  null;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const durationOf = (duration: number | null): string => {
  if (!duration) return t("duration.live");
  const minutes = Math.floor(duration / 60);
  const seconds = Math.floor(duration % 60);
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
};

const bot = new Bot({
  token,
  baseUrl: process.env.VERTICE_URL ?? "http://localhost:8080",
  intents: ["MESSAGES"],
  log: (line) => console.log(`[${new Date().toISOString()}] ${line}`),
});

// The WebRTC transport is loaded here only: without voice, the bot never
// needs it.
const transport = await createWeriftTransport();
// The published track comes **from** this source, and it is what the player
// feeds. Without passing `track`, `Voice` creates another source and the bot
// broadcasts silence.
const source = transport.createAudioSource();
const voice = new Voice(bot, {
  transport: transport,
  track: source.createTrack(),
  log: (line) => console.log(`[Voice] ${line}`),
});

const youtube = new YouTube({
  log: (line) => console.log(`[youtube] ${line}`),
});

type Reply = (text: string) => Promise<unknown>;

interface Context {
  /** Replies in the source text channel where the command came from. */
  reply: Reply;
  /** Source text channel code of origin. */
  channel: string;
  /** Voice room the caller was in (`message.callerVoice`), if any. */
  callerVoice: string | null;
  /** Everything that came after the command name. */
  rest: string;
}

interface Action {
  description: string;
  execute: (context: Context) => Promise<void>;
}

/** Player warnings arrive after the command: go to the last channel used. */
let alertChannel: string | null = null;
/**
 * A `!play` reply already says the track is playing; suppress the first
 * `onTrack` for that same track so the channel does not get it twice.
 */
let announcedTrack: string | null = null;
/** Last track that started, so `!loop track` does not announce it again. */
let lastTrack: string | null = null;
const notify = (text: string): void => {
  const channel = alertChannel ?? bot.channels?.text[0]?.code;
  if (!channel) return;
  void bot.send(channel, text).catch(() => undefined);
};

/** Playback/room reset: the next track is a fresh start, not a repeat. */
const resetTrackAnnouncements = (): void => {
  lastTrack = null;
  announcedTrack = null;
};

const player = new Player({
  source,
  youtube,
  log: (line) => console.log(`[player] ${line}`),
  onTrack: (track) => {
    const repeated = track.id === lastTrack;
    lastTrack = track.id;
    if (announcedTrack === track.id) {
      announcedTrack = null;
      return;
    }
    announcedTrack = null;
    // `!loop track` replays the same id: it is not a change.
    if (repeated) return;
    notify(
      t("notify.now_playing", {
        title: track.title,
        author: track.author ? ` - ${track.author}` : "",
        duration: durationOf(track.duration),
      }),
    );
  },
  onFail: (track, error) => {
    if (announcedTrack === track.id) announcedTrack = null;
    notify(
      t("notify.play_failed", { title: track.title, error: error.message }),
    );
  },
  onEmpty: () => {
    resetTrackAnnouncements();
    notify(t("notify.queue_finished"));
  },
});

/**
 * Video is off by default: the card button turns it on and off. The frame
 * source only exists when it is first needed, so an audio-only session never
 * pays for the video pipeline.
 */
let video: VideoBroadcaster | null = null;
let videoOn = false;

/** Positive integer from the environment, or the fallback. */
const envNumber = (name: string, fallback: number): number => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0
    ? Math.max(2, Math.floor(value))
    : fallback;
};

/** Integer from the environment within [min, max], or the fallback. */
const envInt = (
  name: string,
  fallback: number,
  min: number,
  max: number,
): number => {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.floor(value)))
    : fallback;
};

/** Boolean from the environment (`0`, `false`, `no`, `off` = false). */
const envFlag = (name: string, fallback: boolean): boolean => {
  const value = process.env[name]?.trim().toLowerCase();
  if (!value) return fallback;
  return !["0", "false", "no", "off"].includes(value);
};

/** Published size: the card presets change it at runtime. */
let videoWidth = envNumber("VERTICE_VIDEO_WIDTH", 1280);
let videoHeight = envNumber("VERTICE_VIDEO_HEIGHT", 720);

/** libvpx speed/quality: higher is lighter (0–16). */
const videoCpuUsed = envInt("VERTICE_VIDEO_CPU_USED", 12, 0, 16);
/** ffmpeg/libvpx threads: more than the VM's cores only adds contention. */
const videoThreads = envInt(
  "VERTICE_VIDEO_THREADS",
  Math.max(1, Math.min(4, availableParallelism())),
  1,
  64,
);
/** Only run the encoder while there is a non-bot peer to watch it. */
const videoOnlyWithViewers = envFlag("VERTICE_VIDEO_ONLY_WITH_VIEWERS", true);

/** Picture sizes offered on the card (16:9, even dimensions). */
const VIDEO_SIZES: Record<number, { width: number; height: number }> = {
  480: { width: 854, height: 480 },
  720: { width: 1280, height: 720 },
  1080: { width: 1920, height: 1080 },
};

/** Bundled "broadcast ended" card, one per bot language. */
const END_IMAGES = {
  pt: fileURLToPath(new URL("../assets/stream-ended.pt.png", import.meta.url)),
  en: fileURLToPath(new URL("../assets/stream-ended.en.png", import.meta.url)),
  es: fileURLToPath(new URL("../assets/stream-ended.es.png", import.meta.url)),
} as const;
const END_IMAGE = process.env.VERTICE_VIDEO_END_IMAGE?.trim()
  ? resolve(process.env.VERTICE_VIDEO_END_IMAGE.trim())
  : END_IMAGES[lang];

/** Custom card text; without it the bundled art keeps its baked-in text. */
const END_TITLE = process.env.VERTICE_VIDEO_END_TEXT?.trim();
const END_SUBTITLE = process.env.VERTICE_VIDEO_END_SUBTITLE?.trim();
const END_TEXT =
  END_TITLE || END_SUBTITLE
    ? {
        title: END_TITLE || t("video.ended"),
        subtitle: END_SUBTITLE || t("video.ended_subtitle"),
      }
    : undefined;

/** Applies a size preset; a running encoder re-seeks at the same position. */
const setVideoSize = (width: number, height: number): void => {
  videoWidth = width;
  videoHeight = height;
  video?.setSize(width, height);
};

/** YouTube quality that covers the published picture height. */
const sourceQualityFor = (height: number): string =>
  height >= 1080
    ? "1080p"
    : height >= 720
      ? "720p"
      : height >= 480
        ? "480p"
        : "360p";

/** The video pump, created on the first use. */
const videoPump = (): VideoBroadcaster => {
  if (!video) {
    video = new VideoBroadcaster({
      open: (id, height) => youtube.openVideo(id, sourceQualityFor(height)),
      // The player position is the track clock: turning video on in the middle
      // of a song starts the picture at that same second.
      state: () => ({
        id: player.current?.id ?? null,
        position: player.position,
        paused: player.state === "paused",
      }),
      width: videoWidth,
      height: videoHeight,
      fps: envNumber("VERTICE_VIDEO_FPS", 30),
      bitrate: envNumber("VERTICE_VIDEO_BITRATE", 3000),
      cpuUsed: videoCpuUsed,
      threads: videoThreads,
      endImage: END_IMAGE,
      endTitle: END_TEXT?.title,
      endSubtitle: END_TEXT?.subtitle,
      onFail: (error) => notify(t("video.failed", { error: messageOf(error) })),
      log: (line) => console.log(`[video] ${line}`),
    });
  }
  return video;
};

/** Non-bot peers in the room: with none, nobody can see the picture. */
const viewers = new Set<string>();

/** Starts the pump only when someone can watch it (keeps the track published). */
const syncVideoPump = (): void => {
  if (!videoOn) return;
  if (!videoOnlyWithViewers || viewers.size > 0) video?.start();
  else video?.stop();
};

/** Goes on air with picture (`voice.publish` announces the presence too). */
const turnVideoOn = async (): Promise<void> => {
  const pump = videoPump();
  try {
    await voice.publish(pump.track);
  } catch (error) {
    pump.stop();
    throw error;
  }
  videoOn = true;
  syncVideoPump();
};

/** Takes the picture off air, keeping the audio where it is. */
const turnVideoOff = async (): Promise<void> => {
  videoOn = false;
  video?.stop();
  await voice.publish(null);
};

/** Voice rooms unlocked by the panel for the bot. Accepts the channel objects
 * of the English contract, the bare codes older servers send, and the
 * deprecated `voz` list (when the SDK did not rename it). */
const voiceRooms = (): VoiceRoom[] => {
  type Raw = { code: string; name?: string; nome?: string } | string;
  const channels = bot.channels as { voice?: Raw[]; voz?: Raw[] } | null;
  return (channels?.voice ?? channels?.voz ?? [])
    .map((room) =>
      typeof room === "string"
        ? { code: room, name: room }
        : {
            code: room.code,
            name: room.name ?? room.nome ?? room.code,
          },
    )
    .filter((room) => Boolean(room.code));
};
/** Channel command prefix (`!`, `/`, or none). */
const textChannelOf = (code: string) =>
  bot.channels?.text.find((channel) => channel.code === code) ??
  bot.channels?.text.find((channel) => channel.code === "*") ??
  null;

/** Channel prefix, or `null` when the server did not send one. */
const prefixOf = (code: string): string | null => {
  const channel = textChannelOf(code);
  return channel?.prefix ?? channel?.prefix ?? null;
};

/**
 * Waits for `voice.left` before switching rooms: `voice.sair()` only requests
 * the exit, and entering before confirmation would leave the old room's
 * connections alive.
 */
const waitForLeave = (): Promise<void> =>
  new Promise((resolve) => {
    if (!voice.channel) {
      resolve();
      return;
    }
    const onLeave = () => {
      clearTimeout(timeout);
      bot.off("voice.left", onLeave);
      resolve();
    };
    const timeout = setTimeout(onLeave, 2000);
    bot.on("voice.left", onLeave);
  });

async function enterRoom(code: string): Promise<VoiceEntry | null> {
  if (voice.channel === code) return null;
  if (voice.channel) {
    player.stop();
    resetTrackAnnouncements();
    voice.leave();
    await waitForLeave();
  }
  return await voice.join(code);
}

/**
 * Rooms the server refused for access in this session. The panel lists the room,
 * but the server decides - and a private room (or an unlock that changed after
 * `identify`) only works again when the bot reconnects and receives the new
 * discovery. Remembering the refusal avoids repeating the error on every command.
 */
const noAccess = new Set<string>();

/** `true` when the error is a permission issue (and not network drop or timeout). */
const isAccessDenied = (reason: string): boolean =>
  /acesso|permiss|authoriz|proibid/i.test(reason);

const markNoAccess = (code: string, error: unknown): void => {
  if (!isAccessDenied(messageOf(error))) return;
  noAccess.add(code);
  console.warn(
    `[Voice] ${code} refused by the server: I will not try again until reconnecting`,
  );
};

/** The new discovery (reconnect) may have changed the rooms: clear refusals. */
bot.on("ready", () => noAccess.clear());

/**
 * With no room defined, enters unlocked ones until it finds one **with people** -
 * the last resort when not even `callerVoice` (the caller's room) decided: the
 * gateway only delivers peers of the room the bot itself just entered.
 */
async function findRoomWithPeople(origin: string): Promise<string | null> {
  const order = roomsToScan({ rooms: voiceRooms(), origin });
  if (!order.length) return null;
  /** Last room the bot actually entered (empty, but reachable). */
  let enteredIn: string | null = null;
  for (const room of order) {
    if (noAccess.has(room.code)) continue;
    try {
      const entry = await enterRoom(room.code);
      enteredIn = room.code;
      if (entry?.peers.some((peer) => !peer.bot)) return room.code;
    } catch (error) {
      console.warn(`[Voice] did not enter ${room.code}: ${messageOf(error)}`);
      markNoAccess(room.code, error);
    }
  }
  // Nobody in any: stays in the channel-matching room (or the first) and
  // waits for someone to enter. If even that one does not, stays in the last
  // that accepted.
  const destination = order[0]?.code ?? null;
  if (destination && destination !== enteredIn && !noAccess.has(destination)) {
    try {
      await enterRoom(destination);
      return destination;
    } catch (error) {
      /* the attempts above already notify */
      markNoAccess(destination, error);
    }
  }
  return enteredIn ?? destination;
}

/** Rooms to try, in preference order. */
type Destination = { candidates: string[] } | { error: string };

/**
 * The room to play in, in order of attempts: the explicit request; the caller's
 * voice room; the current room; `VERTICE_.channel`; the one with the same name as
 * the text channel; the only unlocked one. With none, look for people. The whole
 * list goes back to the caller so it can fall to the next one when the server
 * refuses one of them.
 */
async function resolveDestination(
  requested: string | undefined,
  origin: string,
  callerVoice: string | null = null,
): Promise<Destination> {
  const request = {
    rooms: voiceRooms(),
    requested: requested,
    callerVoice: callerVoice,
    preferred: [voice.channel, FIXED_CHANNEL],
    origin,
  };
  const choice = chooseRoom(request);
  if (requested?.trim()) {
    // Requested room is first, not a suggestion: does not swap for another one.
    return "error" in choice ? choice : { candidates: [choice.code] };
  }
  const all = candidateRooms(request).map((room) => room.code);
  const candidates = all.filter((code) => !noAccess.has(code));
  if (candidates.length) return { candidates };
  if (all.length) {
    // All hints for this session were refused by the server: insisting would
    // only repeat the same error until the bot reconnects (new `identify`).
    return {
      error: t("rooms.no_access_all", { rooms: all.join(", ") }),
    };
  }
  const found = await findRoomWithPeople(origin);
  if (found) return { candidates: [found] };
  return "error" in choice ? choice : { candidates: [choice.code] };
}

/**
 * Enters the first room the server accepts.
 *
 * The panel may unlock a room that the server refuses on entry (`The bot does not
 * have access to this room`) - private room, or permission changed after
 * `identify`. In an automatic choice (the caller's room, for example) the bot
 * falls back to the next hint instead of losing the command; in a room requested
 * in the command the list has one item only, so it does not switch rooms on its own.
 */
async function enterDestination(destination: {
  candidates: string[];
}): Promise<
  | { code: string; refused: { code: string; reason: string }[] }
  | { error: string }
> {
  const refused: { code: string; reason: string }[] = [];
  for (const code of destination.candidates) {
    try {
      await enterRoom(code);
      return { code, refused };
    } catch (error) {
      const reason = messageOf(error);
      refused.push({ code, reason });
      markNoAccess(code, error);
      console.warn(`[Voice] did not enter ${code}: ${reason}`);
    }
  }
  if (refused.length === 1) {
    const [only] = refused as [{ code: string; reason: string }];
    return {
      error: t("rooms.no_access", { code: only.code, reason: only.reason }),
    };
  }
  const detail = refused
    .map(({ code, reason }) => `${code}: ${reason}`)
    .join(" | ");
  return {
    error: t("rooms.no_access_many", { detail }),
  };
}

/** Short notice when some automatic room was refused along the way. */
const refusalNotice = (refused: { code: string }[]): string =>
  refused.length
    ? t("rooms.recusa_aviso", {
        rooms: refused.map(({ code }) => code).join(", "),
      })
    : "";

const actions: Record<string, Action> = {
  play: {
    description: t("desc.play"),
    async execute({ reply, channel, callerVoice, rest }) {
      const { request, room } = splitPlay(
        rest,
        (token) => Boolean(findRoom(voiceRooms(), token)),
        // With the wildcard, a room created after the connection still counts in the command.
        (token) => hasWildcard(voiceRooms()) && looksLikeRoomCode(token),
      );
      if (!request) {
        await reply(t("play.empty"));
        return;
      }
      // Resolve the request before dragging the bot to another room.
      let resolved;
      try {
        resolved = await youtube.resolve(request);
      } catch (error) {
        await reply(
          /^https?:/i.test(request)
            ? t("play.link_error", { error: messageOf(error) })
            : t("play.not_found", { request, error: messageOf(error) }),
        );
        return;
      }
      const destination = await resolveDestination(room, channel, callerVoice);
      if ("error" in destination) {
        await reply(destination.error);
        return;
      }
      const entry = await enterDestination(destination);
      if ("error" in entry) {
        await reply(entry.error);
        return;
      }
      // The room the bot actually entered, with the warning of a refusal along the way.
      const where = `${entry.code}${refusalNotice(entry.refused)}`;
      const wasIdle = !player.current;
      const added = player.enqueue(resolved.tracks);
      const chosen = resolved.tracks[0];
      // A single video/search reply already names the track that starts now;
      // playlists only say how many were queued, so the first one is announced.
      if (wasIdle && added > 0 && resolved.kind !== "playlist")
        announcedTrack = chosen?.id ?? null;
      if (added === 0) {
        await reply(
          t("play.already", { title: chosen?.title ?? resolved.title }),
        );
        return;
      }
      if (resolved.kind === "search" && chosen) {
        await reply(
          t("play.searched", {
            title: resolved.title,
            chosen: chosen.title,
            author: chosen.author ? ` - ${chosen.author}` : "",
            duration: durationOf(chosen.duration),
            where,
          }),
        );
        return;
      }
      if (resolved.kind === "playlist") {
        await reply(
          t("play.playlist", { title: resolved.title, n: added, where }),
        );
        return;
      }
      const track = resolved.tracks[0];
      if (!track) {
        await reply(t("play.unavailable"));
        return;
      }
      const playing =
        player.current?.id === track.id && player.state !== "stopped";
      await reply(
        t("play.status", {
          status: playing ? t("status.playing") : t("status.queued"),
          title: track.title,
          author: track.author ? ` - ${track.author}` : "",
          duration: durationOf(track.duration),
          where,
        }),
      );
    },
  },

  pause: {
    description: t("desc.pause"),
    async execute({ reply }) {
      if (!player.pause()) {
        await reply(t("pause.none"));
        return;
      }
      await reply(t("pause.ok", { title: player.current?.title ?? "" }));
    },
  },

  resume: {
    description: t("desc.resume"),
    async execute({ reply }) {
      if (!player.resume()) {
        await reply(t("resume.none"));
        return;
      }
      await reply(t("resume.ok", { title: player.current?.title ?? "" }));
    },
  },

  playlist: {
    description: t("desc.playlist"),
    async execute({ reply }) {
      const current = player.current;
      const upcoming = player.upcoming;
      if (!current && !upcoming.length) {
        await reply(t("playlist.empty"));
        return;
      }
      const lines: string[] = [];
      if (voice.channel)
        lines.push(t("playlist.room", { room: voice.channel }));
      if (current) {
        const status =
          player.state === "paused" ? t("status.paused") : t("status.playing");
        lines.push(
          t("playlist.status", {
            status,
            title: current.title,
            author: current.author,
            duration: durationOf(current.duration),
          }),
        );
      }
      const shown = upcoming.slice(0, 15);
      shown.forEach((track, index) => {
        lines.push(
          `${index + 1}. ${track.title} - ${track.author} (${durationOf(track.duration)})`,
        );
      });
      if (upcoming.length > shown.length)
        lines.push(t("playlist.more", { n: upcoming.length - shown.length }));
      await reply(lines.join("\n"));
    },
  },

  enter: {
    description: t("desc.enter"),
    async execute({ reply, channel, callerVoice, rest }) {
      const room = rest.split(/\s+/).filter(Boolean)[0];
      const destination = await resolveDestination(room, channel, callerVoice);
      if ("error" in destination) {
        await reply(destination.error);
        return;
      }
      if (voice.channel && destination.candidates[0] === voice.channel) {
        await reply(t("enter.already", { room: voice.channel }));
        return;
      }
      const entry = await enterDestination(destination);
      if ("error" in entry) {
        await reply(entry.error);
        return;
      }
      await reply(
        t("enter.ok", { room: `${entry.code}${refusalNotice(entry.refused)}` }),
      );
    },
  },

  stop: {
    description: t("desc.stop"),
    async execute({ reply }) {
      const had = Boolean(player.current || player.upcoming.length);
      player.stop();
      resetTrackAnnouncements();
      await reply(had ? t("stop.ok") : t("stop.none"));
    },
  },

  leave: {
    description: t("desc.leave"),
    async execute({ reply }) {
      const wasIn = voice.channel;
      player.stop();
      resetTrackAnnouncements();
      voice.leave();
      await reply(wasIn ? t("leave.left") : t("leave.not_in"));
    },
  },

  next: {
    description: t("desc.next"),
    async execute({ reply }) {
      if (!player.current) {
        await reply(t("next.none"));
        return;
      }
      const title = player.current.title;
      player.skip();
      await reply(t("next.skipped", { title }));
    },
  },

  skip: {
    description: t("desc.skip"),
    async execute(context) {
      await actions.next!.execute(context);
    },
  },

  shuffle: {
    description: t("desc.shuffle"),
    async execute({ reply }) {
      const before = player.upcoming.length;
      if (before === 0) {
        await reply(t("shuffle.empty"));
        return;
      }
      player.shuffle();
      await reply(t("shuffle.ok", { n: before }));
    },
  },

  loop: {
    description: t("desc.loop"),
    async execute({ reply, rest }) {
      const mode = rest.trim().toLowerCase();
      if (!mode || mode === "status") {
        await reply(t("loop.status", { mode: player.loop }));
        return;
      }
      if (
        mode !== "off" &&
        mode !== "track" &&
        mode !== "queue" &&
        mode !== "on"
      ) {
        await reply(t("loop.usage"));
        return;
      }
      const next =
        mode === "on" ? "queue" : (mode as "off" | "track" | "queue");
      player.setLoop(next);
      await reply(t("loop.status", { mode: player.loop }));
    },
  },

  preview: {
    description: t("desc.preview"),
    async execute({ reply }) {
      const next = player.upcoming[0];
      if (!next && !player.current) {
        await reply(t("preview.empty"));
        return;
      }
      if (next) {
        await reply(
          t("preview.next", {
            title: next.title,
            author: next.author ? ` - ${next.author}` : "",
            duration: durationOf(next.duration),
          }),
        );
      } else {
        await reply(t("preview.none"));
      }
    },
  },

  video: {
    description: t("desc.video"),
    async execute({ reply, rest }) {
      const asked = /^(\d{3,4})p?$/i.exec(rest.trim())?.[1];
      if (asked) {
        const preset = VIDEO_SIZES[Number(asked)];
        if (!preset) {
          await reply(t("video.quality_usage"));
          return;
        }
        setVideoSize(preset.width, preset.height);
        await reply(t("video.quality_ok", { height: asked }));
        return;
      }
      if (videoOn) {
        await turnVideoOff();
        await reply(t("video.off"));
        return;
      }
      if (!voice.channel) {
        await reply(t("video.no_room"));
        return;
      }
      try {
        await turnVideoOn();
      } catch (error) {
        video?.stop();
        videoOn = false;
        await voice.publish(null).catch(() => undefined);
        await reply(t("video.failed", { error: messageOf(error) }));
        return;
      }
      await reply(player.current ? t("video.on") : t("video.waiting"));
    },
  },

  queue: {
    description: t("desc.queue"),
    async execute(context) {
      await actions.playlist!.execute(context);
    },
  },

  help: {
    description: t("desc.help"),
    async execute({ reply }) {
      const lines = Object.entries(actions).map(
        ([name, action]) => `- ${name} — ${action.description}`,
      );
      await reply([t("help.title"), ...lines].join("\n"));
    },
  },
};

// --- Card buttons (voice stage) ---------------------------------------------
// Seven icon buttons under the bot name (pause/resume, next, shuffle, video,
// loop, stop, leave) plus a text item with the 480p/720p/1080p presets. A click
// arrives in `interaction.created` with the action id, so the button runs
// exactly the same action as the text command.
const ICONS = {
  pause:
    '<svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M6 5v14l9-7zM17 5h2v14h-2z"/></svg>',
  shuffle:
    '<svg viewBox="0 0 24 24"><path d="M16 3h5v5h-2V6.4l-4.3 4.3-1.4-1.4L17.6 5H16zM3 5h4.2l3.3 3.3-1.4 1.4L6.4 7H3zM16 21h5v-5h-2v1.6l-4.3-4.3-1.4 1.4 4.3 4.3H16zM3 19h4.2l10-10 1.4 1.4-10 10H3z"/></svg>',
  loop: '<svg viewBox="0 0 24 24"><path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><path d="M6 6h12v12H6z"/></svg>',
  leave:
    '<svg viewBox="0 0 24 24"><path d="M10 3H5v18h5v-2H7V5h3V3zm4.6 5.6L13.2 10l2 2H9v2h6.2l-2 2 1.4 1.4L19 12l-4.4-4.4z"/></svg>',
  video: `
<svg width="800px" height="800px" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
<path fill-rule="evenodd" clip-rule="evenodd" d="M22 16.0001V12.0001C22 9.17169 22 7.75747 21.1213 6.87879C20.296 6.05349 18.9983 6.00336 16.5 6.00031V21.9999C18.9983 21.9969 20.296 21.9467 21.1213 21.1214C22 20.2428 22 18.8285 22 16.0001ZM19 11C19.5523 11 20 11.4477 20 12C20 12.5523 19.5523 13 19 13C18.4477 13 18 12.5523 18 12C18 11.4477 18.4477 11 19 11ZM19 15C19.5523 15 20 15.4477 20 16C20 16.5523 19.5523 17 19 17C18.4477 17 18 16.5523 18 16C18 15.4477 18.4477 15 19 15Z"/>
<path d="M15.5694 3.48811L13.4163 6.00011H15V22.0001L8 22.0001C5.17157 22.0001 3.75736 22.0001 2.87868 21.1214C2 20.2428 2 18.8285 2 16.0001V12.0001C2 9.17169 2 7.75747 2.87868 6.87879C3.75736 6.00011 5.17157 6.00011 8 6.00011H10.5837L8.43054 3.48811C8.16098 3.17361 8.1974 2.70014 8.51189 2.43057C8.82639 2.16101 9.29986 2.19743 9.56943 2.51192L12 5.34757L14.4305 2.51192C14.7001 2.19743 15.1736 2.161 15.4881 2.43057C15.8026 2.70014 15.839 3.17361 15.5694 3.48811Z"/>
</svg>
`,
  videoOff: `<svg width="800px" height="800px" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
<path fill-rule="evenodd" clip-rule="evenodd" d="M22 16.0001V12.0001C22 9.17169 22 7.75747 21.1213 6.87879C20.296 6.05349 18.9983 6.00336 16.5 6.00031V21.9999C18.9983 21.9969 20.296 21.9467 21.1213 21.1214C22 20.2428 22 18.8285 22 16.0001ZM19 11C19.5523 11 20 11.4477 20 12C20 12.5523 19.5523 13 19 13C18.4477 13 18 12.5523 18 12C18 11.4477 18.4477 11 19 11ZM19 15C19.5523 15 20 15.4477 20 16C20 16.5523 19.5523 17 19 17C18.4477 17 18 16.5523 18 16C18 15.4477 18.4477 15 19 15Z" fill="#ef806b"/>
<path d="M15.5694 3.48811L13.4163 6.00011H15V22.0001L8 22.0001C5.17157 22.0001 3.75736 22.0001 2.87868 21.1214C2 20.2428 2 18.8285 2 16.0001V12.0001C2 9.17169 2 7.75747 2.87868 6.87879C3.75736 6.00011 5.17157 6.00011 8 6.00011H10.5837L8.43054 3.48811C8.16098 3.17361 8.1974 2.70014 8.51189 2.43057C8.82639 2.16101 9.29986 2.19743 9.56943 2.51192L12 5.34757L14.4305 2.51192C14.7001 2.19743 15.1736 2.161 15.4881 2.43057C15.8026 2.70014 15.839 3.17361 15.5694 3.48811Z" fill="#ef806b"/>
</svg>`,
  quality: `<svg width="800px" height="800px" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
<path fill-rule="evenodd" clip-rule="evenodd" d="M2 12C2 7.28595 2 4.92893 3.46447 3.46447C4.92893 2 7.28595 2 12 2C16.714 2 19.0711 2 20.5355 3.46447C22 4.92893 22 7.28595 22 12C22 16.714 22 19.0711 20.5355 20.5355C19.0711 22 16.714 22 12 22C7.28595 22 4.92893 22 3.46447 20.5355C2 19.0711 2 16.714 2 12ZM6.25 8C6.25 7.58579 5.91421 7.25 5.5 7.25C5.08579 7.25 4.75 7.58579 4.75 8V16C4.75 16.4142 5.08579 16.75 5.5 16.75C5.91421 16.75 6.25 16.4142 6.25 16V12.75H9.56482V16C9.56482 16.4142 9.9006 16.75 10.3148 16.75C10.729 16.75 11.0648 16.4142 11.0648 16V8C11.0648 7.58579 10.729 7.25 10.3148 7.25C9.9006 7.25 9.56482 7.58579 9.56482 8V11.25H6.25V8ZM11.9722 8.8C11.9722 7.81979 12.8753 7.25 13.6852 7.25C16.6224 7.25 19.25 9.25248 19.25 12C19.25 14.7475 16.6224 16.75 13.6852 16.75C12.8753 16.75 11.9722 16.1802 11.9722 15.2V8.8ZM13.4722 8.82154C13.4749 8.81881 13.4785 8.81535 13.4835 8.81121C13.5161 8.78415 13.585 8.75 13.6852 8.75C16.0663 8.75 17.75 10.3292 17.75 12C17.75 13.6708 16.0663 15.25 13.6852 15.25C13.585 15.25 13.5161 15.2159 13.4835 15.1888C13.4785 15.1847 13.4749 15.1812 13.4722 15.1785V8.82154Z"/>
</svg>`,
} as const;

const BUTTON_ACTIONS: Record<string, keyof typeof actions> = {
  "radio.next": "next",
  "radio.shuffle": "shuffle",
  "radio.video": "video",
  "radio.stop": "stop",
  "radio.leave": "leave",
};

/** Rebuilds the card buttons; call after anything that changes the state. */
const refreshButtons = (): void => {
  const paused = player.state === "paused";
  const buttons = [
    {
      action: "radio.toggle",
      icon: paused ? ICONS.play : ICONS.pause,
      actionText: paused ? t("btn.resume") : t("btn.pause"),
    },
    { action: "radio.next", icon: ICONS.next, actionText: t("btn.next") },
    {
      action: "radio.shuffle",
      icon: ICONS.shuffle,
      actionText: t("btn.shuffle"),
    },
    {
      action: "radio.loop",
      icon: ICONS.loop,
      actionText: t("btn.loop", { mode: player.loop }),
    },

    {
      action: "radio.video",
      icon: videoOn ? ICONS.videoOff : ICONS.video,
      actionText: videoOn ? t("btn.video_off") : t("btn.video"),
    },
    {
      texto: `${t("video.quality")}: ${videoHeight}p \n [480p] [720p] [1080p]`,
      icon: ICONS.quality,
      actions: {
        "480p": { action: "radio.size.480", actionText: "480p" },
        "720p": { action: "radio.size.720", actionText: "720p" },
        "1080p": { action: "radio.size.1080", actionText: "1080p" },
      },
    },

    { action: "radio.stop", icon: ICONS.stop, actionText: t("btn.stop") },
    { action: "radio.leave", icon: ICONS.leave, actionText: t("btn.leave") },
    // Text item: the card shows the current size; the click opens a popup with
    // the three presets. Keys become buttons on the popup.
  ] as BotButton[];
  bot.buttons(buttons);
  // Old servers only understand the Portuguese action field; the new ones
  // understand both. Sending the alias keeps the card working on either.
  if (bot.state === "ready") bot.act("buttons", { botoes: buttons });
};

/** Announces commands again after connecting (old servers ignore the
 * English fields that `identify` carries, so they need `comandos`). */
const announceCommands = (): void => {
  if (bot.state !== "ready") return;
  const commands = bot.commands;
  bot.act("commands", { commands, comandos: commands });
};

bot.on("ready", () => {
  announceCommands();
  refreshButtons();
});

/** Executes an action and keeps the card in sync, for commands and buttons. */
const runAction = async (name: string, context: Context): Promise<void> => {
  try {
    await actions[name]!.execute(context);
  } finally {
    refreshButtons();
  }
};

// Each action becomes a command announced to the server (the client
// autocomplete uses the channel prefix - with `/` in the panel, the same name
// becomes `/play`).
for (const [name, action] of Object.entries(actions)) {
  bot.command(name, { descricao: action.description }, async (context) => {
    alertChannel = context.channel.code;
    await runAction(name, {
      reply: context.reply,
      channel: context.channel.code,
      // The event says which voice room the author was in when sending the command.
      callerVoice: context.message.authorVoice?.code ?? null,
      rest: context.rest,
    });
  });
}

/**
 * Card button clicks. `room` is the text channel of the card (when present);
 * the reply goes there, and the clicker's voice room is used as the hint for
 * the few actions that accept one.
 */
bot.on("interaction.created", ({ action, room, author, authorVoice }) => {
  const channel = room ?? alertChannel;
  // A button click is the latest interaction: announce the next track here too.
  if (room) alertChannel = room;
  const context: Context = {
    reply: (answer) =>
      channel ? bot.send(channel, answer) : Promise.resolve(),
    channel: channel ?? "",
    callerVoice: authorVoice?.code ?? null,
    rest: "",
  };
  console.log(`${author ?? "?"} clicked ${action}${room ? ` in ${room}` : ""}`);
  void (async () => {
    try {
      const size = /^radio\.size\.(\d+)$/.exec(action);
      if (size) {
        const height = Number(size[1]);
        const preset = VIDEO_SIZES[height];
        if (!preset) {
          await context.reply(t("video.quality_usage"));
          return;
        }
        setVideoSize(preset.width, preset.height);
        await context.reply(t("video.quality_ok", { height }));
        return;
      }
      if (action === "radio.toggle") {
        const chosen =
          player.state === "paused" ? actions.resume! : actions.pause!;
        await chosen.execute(context);
      } else if (action === "radio.loop") {
        const modes = ["off", "track", "queue"] as const;
        const next = modes[(modes.indexOf(player.loop) + 1) % modes.length]!;
        player.setLoop(next);
        await context.reply(t("loop.status", { mode: player.loop }));
      } else {
        const name = BUTTON_ACTIONS[action];
        if (name) await actions[name]!.execute(context);
      }
    } catch (error) {
      console.error(`[interaction] ${action}: ${messageOf(error)}`);
      await context
        .reply(t("interaction.failed", { error: messageOf(error) }))
        .catch(() => undefined);
    } finally {
      refreshButtons();
    }
  })();
});

/** IDs already handled, so `mention` + `message.created` do not run twice. */
const alreadyHandled = new Set<string>();
const NAMES = Object.keys(actions);

/** Runs a command that arrived outside the normal path (`/` without prefix, `@bot`). */
function dispatch(
  text: string,
  channel: string,
  id: string | null,
  callerVoice: string | null,
): void {
  if (id && alreadyHandled.has(id)) return;
  const found = commandIn(text, NAMES);
  if (!found) return;
  if (id) {
    alreadyHandled.add(id);
    if (alreadyHandled.size > 50) {
      const oldest = alreadyHandled.values().next().value;
      if (oldest) alreadyHandled.delete(oldest);
    }
  }
  alertChannel = channel;
  void runAction(found.name, {
    reply: (answer) => bot.send(channel, answer),
    channel,
    callerVoice: callerVoice,
    rest: found.rest,
  }).catch((error) => console.error(`[${found.name}] ${messageOf(error)}`));
}

bot.on("message.created", (message) => {
  if (message.authorIsBot) return;
  console.log(`${message.author}: ${message.text ?? "(no text)"}`);
  const text = message.text?.trim() ?? "";
  const channel = message.room;
  if (!channel || !text) return;
  const prefix = prefixOf(channel);
  // Legacy server that did not send the channel prefix: the SDK cannot strip
  // `!`/`/`, so it never matches `!play`. Dispatch it here instead.
  if (prefix === null) {
    if (/^[!/]/.test(text))
      dispatch(text, channel, message.id, message.authorVoice?.code ?? null);
    return;
  }
  if (!text.startsWith("/")) return;
  // Channel with prefix `/`: `bot.command` already handled it. Here is the
  // channel **without** prefix, where the SDK sees the token `/play` and does
  // not match the command `play`.
  if (prefix === "/") return;
  dispatch(text, channel, message.id, message.authorVoice?.code ?? null);
});

// `mention` crosses the channel prefix: it makes the command work in any
// room, including ones that only let pass things starting with `!`.
bot.on("mention", (message) => {
  if (message.authorIsBot) return;
  const channel = message.room;
  const text = message.text?.trim() ?? "";
  if (!channel || !text) return;
  const prefix = prefixOf(channel);
  // Message that already passed the prefix was handled by `bot.command`.
  if (prefix && text.startsWith(prefix)) return;
  dispatch(
    stripMention(text),
    channel,
    message.id,
    message.authorVoice?.code ?? null,
  );
});

// Who can watch the picture: peers already in the room on join, and the ones
// that enter/leave later. Bots are ignored — they have no one to show it to.
bot.on("voice.joined", (entry) => {
  viewers.clear();
  for (const peer of entry.peers) if (peer.bot !== true) viewers.add(peer.id);
  syncVideoPump();
});
bot.on("voice.peer.joined", (peer) => {
  console.log(`entered ${peer.name}`);
  if (peer.bot !== true) viewers.add(peer.id);
  syncVideoPump();
});
bot.on("voice.peer.left", ({ id }) => {
  viewers.delete(id);
  syncVideoPump();
});
bot.on("voice.left", () => {
  viewers.clear();
  resetTrackAnnouncements();
  void turnVideoOff().catch(() => undefined);
  player.stop();
  refreshButtons();
});

// Buttons are announced on `identify`; setting them before `start()` means the
// card is already complete on the first connection.
refreshButtons();

try {
  await bot.start();
} catch (error) {
  // Wrong token, server down: without the gateway there is no bot or voice.
  console.error(t("could_not_connect", { error: messageOf(error) }));
  transport.close();
  process.exit(1);
}
console.log(t("connected", { user: bot.bot?.username ?? "" }));
// The panel lists the bot voice rooms, but the server authorizes entry:
// if it refuses one, the error appears in `[voice]` and the bot falls to the
// next hint. This log helps separate "not unlocked in the panel" from
// "the server refused".
console.log(t("voice_rooms", { rooms: listRooms(voiceRooms()) }));

const shutdown = async () => {
  video?.stop();
  player.stop();
  voice.leave();
  // Leaves `voice.leave` to exit on the socket: without it, the server only
  // frees the slot when it notices the connection dropped (the pair exits
  // with a different reason).
  await new Promise((resolve) => setTimeout(resolve, 100));
  await bot.stop();
  transport.close();
  process.exit(0);
};
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => void shutdown());
