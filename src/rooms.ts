// Choice of voice room to play audio in.
import { t } from "./i18n.ts";
import "./locales/pt.ts";
import "./locales/en.ts";
import "./locales/es.ts";

// The event that carries the command loads `callerVoice`: the voice room where
// the person who wrote was at that instant (snapshot of the event, not live
// presence). It is the best hint of "the person's room" and beats the room
// the bot is already in, `VERTICE_CHANNEL` and the text channel. Without it,
// the room ends up being the one the command asked for, the current room,
// `VERTICE_CHANNEL` or the text channel the command came from - the Vértice
// convention is for the voice room to share the same code (or name) with
// the text channel.

export interface VoiceRoom {
  code: string;
  name: string;
}

export type Choice = { code: string } | { error: string };

export interface RoomRequest {
  /** The voice rooms the panel unlocked for the bot. */
  rooms: readonly VoiceRoom[];
  /** What the command asked for (`!play <link> musica`). */
  requested?: string;
  /** The voice room the caller was in (`message.callerVoice`). Beats the
   * preferences because it is where the person actually is; if they are not
   * unlocked for the bot, it is ignored and the choice follows the next
   * hints. */
  callerVoice?: string | null;
  /** Candidates in order, when the command asked for nothing
   * (`current`, `VERTICE_CHANNEL`). */
  preferred?: readonly (string | null | undefined)[];
  /** Text channel the command came from. */
  origin: string;
}

const withoutAccent = (value: string): string =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

/** The code the panel uses for "all rooms" (`voiceChannels: ["*"]`). */
export const WILDCARD = "*";

/** Has the panel unlocked **all** voice rooms? */
export const hasWildcard = (rooms: readonly VoiceRoom[]): boolean =>
  rooms.some((room) => room.code === WILDCARD);

/** Room code of Vértice: up to 8 characters, no spaces and no accents. */
export const looksLikeRoomCode = (value: string): boolean => /^[A-Za-z0-9_-]{1,8}$/.test(value);

/** Room by code (`musica`) or name (`Musica`), case-insensitive and
 * accent-insensitive. */
export function findRoom(
  rooms: readonly VoiceRoom[],
  wanted: string,
): VoiceRoom | null {
  const target = withoutAccent(wanted);
  if (!target) return null;
  return (
    rooms.find((room) => withoutAccent(room.code) === target) ??
    rooms.find((room) => withoutAccent(room.name) === target) ??
    null
  );
}

/**
 * The requested room, resolved. With the wildcard, `*` means "any": a code
 * that is not in the list still counts, because the list is a snapshot of
 * the connection and the room can have been created (or unlocked) afterwards
 * - the server is the one that decides in real time. Without the wildcard,
 * only what is in the list.
 */
function resolve(
  rooms: readonly VoiceRoom[],
  wanted: string | null | undefined,
): VoiceRoom | null {
  const target = (wanted ?? "").trim();
  if (!target) return null;
  const found = findRoom(rooms, target);
  if (found) return found;
  if (!hasWildcard(rooms) || !looksLikeRoomCode(target)) return null;
  return { code: target.toUpperCase(), name: target };
}

export const listRooms = (rooms: readonly VoiceRoom[]): string => {
  const names = rooms
    .filter((room) => room.code !== WILDCARD)
    .map((room) => `${room.code} (${room.name})`);
  if (hasWildcard(rooms)) names.push(t("rooms.all_rooms"));
  return names.join(", ") || t("rooms.none");
};

/**
 * The rooms that serve the request, in preference order and without
 * repetition: the caller's (`autorVoz`), the preferences (current room,
 * `VERTICE_CHANNEL`), the source text channel, and finally the only unlocked
 * one. Empty list = nothing decided (the `chooseRoom` turns this into the
 * error that teaches how to ask).
 */
export function candidateRooms({
  rooms,
  callerVoice,
  preferred = [],
  origin,
}: Omit<RoomRequest, "requested">): VoiceRoom[] {
  const order: VoiceRoom[] = [];
  const seen = new Set<string>();
  const include = (room: VoiceRoom | null): void => {
    if (!room || seen.has(room.code)) return;
    seen.add(room.code);
    order.push(room);
  };
  include(resolve(rooms, callerVoice));
  for (const candidate of preferred) include(resolve(rooms, candidate));
  include(resolve(rooms, origin));
  // With the wildcard the list is already "all", and `*` is not a room:
  // it never enters.
  if (!hasWildcard(rooms) && rooms.length === 1) include(rooms[0] ?? null);
  return order;
}

/**
 * The rooms to scan when no hint decided: the text channel first, the
 * others afterwards. With the wildcard, the text channel is still in even
 * though it is not in the connection snapshot (room created afterwards),
 * and `*` never enters - it is not a room.
 */
export function roomsToScan({
  rooms,
  origin,
}: {
  rooms: readonly VoiceRoom[];
  origin: string;
}): VoiceRoom[] {
  const order: VoiceRoom[] = [];
  const seen = new Set<string>();
  const include = (room: VoiceRoom | null): void => {
    if (!room || seen.has(room.code)) return;
    seen.add(room.code);
    order.push(room);
  };
  include(resolve(rooms, origin));
  for (const room of rooms) if (room.code !== WILDCARD) include(room);
  return order;
}

/**
 * The room to play in: what the command asked for, the voice room of the
 * caller (`autorVoz`), the preferences (current room, `VERTICE_CHANNEL`),
 * the source text channel, and finally the only unlocked room. With
 * nothing found, returns an error that teaches how to ask.
 */
export function chooseRoom(request: RoomRequest): Choice {
  if (!request.rooms.length) return { error: t("rooms.no_unlocked") };

  const explicit = request.requested?.trim();
  if (explicit) {
    const found = resolve(request.rooms, explicit);
    if (found) return { code: found.code };
    return {
      error: t("rooms.no_room", { requested: explicit, rooms: listRooms(request.rooms) }),
    };
  }

  const first = candidateRooms(request)[0];
  if (first) return { code: first.code };

  const example = request.rooms.find((room) => room.code !== WILDCARD)?.code ?? "ROOM";
  return {
    error: t("rooms.no_dest", { example: example, rooms: listRooms(request.rooms) }),
  };
}
