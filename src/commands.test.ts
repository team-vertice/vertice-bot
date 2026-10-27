// How the bot reads a command, without network and without bot.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { commandIn, splitPlay, stripMention } from "./commands.ts";

const actions = ["play", "pause", "resume", "playlist", "enter", "leave"];

describe("commandIn", () => {
  it("reads with prefix, with slash and without prefix", () => {
    assert.deepEqual(commandIn("play https://youtu.be/x", actions), {
      name: "play",
      rest: "https://youtu.be/x",
    });
    assert.deepEqual(commandIn("!play https://youtu.be/x", actions), {
      name: "play",
      rest: "https://youtu.be/x",
    });
    assert.deepEqual(commandIn("/play https://youtu.be/x", actions), {
      name: "play",
      rest: "https://youtu.be/x",
    });
  });

  it("does not confuse `playlist` with `play`", () => {
    assert.equal(commandIn("!playlist", actions)?.name, "playlist");
    assert.equal(commandIn("playlist", actions)?.rest, "");
  });

  it("finds the command after a mention with a space in the name", () => {
    const text = stripMention("@Music Patio play https://youtu.be/x");
    assert.deepEqual(commandIn(text, actions), {
      name: "play",
      rest: "https://youtu.be/x",
    });
  });

  it("ignores non-command conversation", () => {
    assert.equal(commandIn("hi, how are you?", actions), null);
    assert.equal(commandIn("", actions), null);
    assert.equal(commandIn("i want to hear a song", actions), null);
  });

  it("does not accept a command in the middle of a long sentence", () => {
    assert.equal(commandIn("a very long sentence with play in the middle", actions), null);
  });
});

describe("stripMention", () => {
  it("strips one or several `@` from the start", () => {
    assert.equal(stripMention("@bot play x"), "play x");
    assert.equal(stripMention("@bot @other play x"), "play x");
    assert.equal(stripMention("play x"), "play x");
    assert.equal(stripMention("  @bot   play x  "), "play x");
  });
});

describe("splitPlay", () => {
  const rooms = new Set(["patio", "musica"]);
  const isRoom = (token: string) => rooms.has(token.toLowerCase());

  it("link only, no room", () => {
    assert.deepEqual(splitPlay("https://youtu.be/dQw4w9WgXcQ", isRoom), {
      request: "https://youtu.be/dQw4w9WgXcQ",
    });
  });

  it("link with room at the end", () => {
    assert.deepEqual(splitPlay("https://youtu.be/dQw4w9WgXcQ patIO", isRoom), {
      request: "https://youtu.be/dQw4w9WgXcQ",
      room: "patIO",
    });
  });

  it("search term with spaces stays whole", () => {
    assert.deepEqual(splitPlay("legiao urbana tempo perdido", isRoom), {
      request: "legiao urbana tempo perdido",
    });
  });

  it("term with room at the end removes only the room", () => {
    assert.deepEqual(splitPlay("legiao urbana MUSICA", isRoom), {
      request: "legiao urbana",
      room: "MUSICA",
    });
  });

  it("word that is not a room stays in the term", () => {
    assert.deepEqual(splitPlay("songs from the yard", isRoom), {
      request: "songs from the yard",
    });
  });

  it("empty does not become a request", () => {
    assert.deepEqual(splitPlay("   ", isRoom), { request: "" });
  });

  // Wildcard: a room created after the connection is not in the list, but
  // the code is still valid.
  const isCode = (token: string) => /^[A-Za-z0-9_-]{1,8}$/.test(token);

  it("with wildcard, code at the end of a link counts as room", () => {
    assert.deepEqual(
      splitPlay("https://youtu.be/dQw4w9WgXcQ NOVA", isRoom, isCode),
      { request: "https://youtu.be/dQw4w9WgXcQ", room: "NOVA" },
    );
  });

  it("with wildcard, search by term stays whole", () => {
    assert.deepEqual(splitPlay("legiao urbana", isRoom, isCode), {
      request: "legiao urbana",
    });
    assert.deepEqual(splitPlay("legiao urbana tempo", isRoom, isCode), {
      request: "legiao urbana tempo",
    });
  });
});
