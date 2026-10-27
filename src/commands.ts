// Read a typed command: with `!`, with `/`, without prefix, or after `@bot`.
// Pure functions — `radio.ts` only calls them, and tests need no server.
export interface ParsedCommand {
  name: string;
  /** Everything that came after the command. */
  rest: string;
}

/** Strip leading `@` (user or bot display name). */
export const stripMention = (text: string): string =>
  text.trim().replace(/^(?:@\S+\s*)+/, "").trim();

/**
 * The first known token, with `!`/`/` or without. The first tokens are scanned
 * (not only the first) because a mention can survive `stripMention` — `@Music
 * Patio play x` leaves `do Patio play x`.
 */
export function commandIn(
  text: string,
  known: readonly string[],
): ParsedCommand | null {
  const parts = text.trim().split(/\s+/);
  for (const [index, part] of parts.slice(0, 4).entries()) {
    const name = part.replace(/^[!/]/, "").toLowerCase();
    if (known.includes(name)) {
      return { name, rest: parts.slice(index + 1).join(" ") };
    }
  }
  return null;
}

export interface PlayRequest {
  /** The link or search term. */
  request: string;
  /** The room asked at the end of the command, if any. */
  room?: string;
}

/**
 * `!play <link|term> [room]`: the last token is a room only when it exists
 * among the unlocked rooms — so `!play legiao urbana` searches the whole
 * phrase instead of treating "urbana" as a room.
 *
 * `isCode` covers the bot with a wildcard, where the room may have been
 * created after the connection and not be in the list: the code is then
 * valid, but **only when the request is a link** — that is what separates
 * `!play https://… NOVA` from `!play legiao urbana`.
 */
export function splitPlay(
  rest: string,
  isRoom: (token: string) => boolean,
  isCode: (token: string) => boolean = () => false,
): PlayRequest {
  const parts = rest.trim().split(/\s+/).filter(Boolean);
  const last = parts.at(-1);
  if (parts.length > 1 && last) {
    const request = parts.slice(0, -1).join(" ");
    if (isRoom(last) || (/^https?:\/\//i.test(request) && isCode(last)))
      return { request, room: last };
  }
  return { request: parts.join(" ") };
}
