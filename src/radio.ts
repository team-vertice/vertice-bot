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
// The voice card also carries six buttons (pause/resume, next, shuffle, loop,
// stop, leave) announced with `bot.buttons`; clicks arrive in
// `interaction.created` and run the same actions as the text commands.
import "./env.ts";
import { t } from "./i18n.ts";
import "./locales/pt.ts";
import "./locales/en.ts";
import "./locales/es.ts";
import {
  Bot,
  Voice,
  createWeriftTransport,
  type VoiceEntry,
} from "@openvertice/bot-sdk";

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
const notify = (text: string): void => {
  const channel = alertChannel ?? bot.channels?.text[0]?.code;
  if (!channel) return;
  void bot.send(channel, text).catch(() => undefined);
};

const player = new Player({
  source,
  youtube,
  log: (line) => console.log(`[player] ${line}`),
  onFail: (track, error) =>
    notify(
      t("notify.play_failed", { title: track.title, error: error.message }),
    ),
  onEmpty: () => notify(t("notify.queue_empty")),
});

/** Voice rooms unlocked by the panel for the bot. Accepts the channel objects
 * of the English contract, the bare codes older servers send, and the
 * deprecated `voz` list (when the SDK did not rename it). */
const voiceRooms = (): VoiceRoom[] => {
  type Raw = { code: string; name?: string; nome?: string } | string;
  const channels = bot.channels as
    | { voice?: Raw[]; voz?: Raw[] }
    | null;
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
  return channel?.prefix ?? channel?.prefixo ?? null;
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
  /acesso|permiss|autoriz|proibid/i.test(reason);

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
      const added = player.enqueue(resolved.tracks);
      const chosen = resolved.tracks[0];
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
      await reply(had ? t("stop.ok") : t("stop.none"));
    },
  },

  leave: {
    description: t("desc.leave"),
    async execute({ reply }) {
      const wasIn = voice.channel;
      player.stop();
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
// Six icon buttons under the bot name: pause/resume, next, shuffle, loop,
// stop and leave. A click arrives in `interaction.created` with the action id,
// so the button runs exactly the same action as the text command.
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
} as const;

const BUTTON_ACTIONS: Record<string, keyof typeof actions> = {
  "radio.next": "next",
  "radio.shuffle": "shuffle",
  "radio.stop": "stop",
  "radio.leave": "leave",
};

/** Rebuilds the card buttons; call after anything that changes the state. */
const refreshButtons = (): void => {
  const paused = player.state === "paused";
  const buttons = [
    {
      action: "radio.toggle",
      Icone: paused ? ICONS.play : ICONS.pause,
      actionText: paused ? t("btn.resume") : t("btn.pause"),
    },
    { action: "radio.next", Icone: ICONS.next, actionText: t("btn.next") },
    {
      action: "radio.shuffle",
      Icone: ICONS.shuffle,
      actionText: t("btn.shuffle"),
    },
    {
      action: "radio.loop",
      Icone: ICONS.loop,
      actionText: t("btn.loop", { mode: player.loop }),
    },
    { action: "radio.stop", Icone: ICONS.stop, actionText: t("btn.stop") },
    { action: "radio.leave", Icone: ICONS.leave, actionText: t("btn.leave") },
  ];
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
 * Card button clicks. `sala` is the text channel of the card (when present);
 * the reply goes there, and the clicker's voice room is used as the hint for
 * the few actions that accept one.
 */
bot.on("interaction.created", ({ action, sala, autor, autorVoz }) => {
  const channel = sala ?? alertChannel;
  const context: Context = {
    reply: (answer) =>
      channel ? bot.send(channel, answer) : Promise.resolve(),
    channel: channel ?? "",
    callerVoice: autorVoz?.code ?? null,
    rest: "",
  };
  console.log(`${autor ?? "?"} clicked ${action}${sala ? ` in ${sala}` : ""}`);
  void (async () => {
    try {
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

bot.on("voice.peer.joined", ({ nome }) => console.log(`entered ${nome}`));
bot.on("voice.left", () => {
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
console.log(t("connected", { user: bot.bot?.usuario ?? "" }));
// The panel lists the bot voice rooms, but the server authorizes entry:
// if it refuses one, the error appears in `[voice]` and the bot falls to the
// next hint. This log helps separate "not unlocked in the panel" from
// "the server refused".
console.log(t("voice_rooms", { rooms: listRooms(voiceRooms()) }));

const shutdown = async () => {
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
