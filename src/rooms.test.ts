// The voice room choice, without network and without bot.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  findRoom,
  chooseRoom,
  listRooms,
  candidateRooms,
  roomsToScan,
  hasWildcard,
  type VoiceRoom,
} from "./rooms.ts";

const rooms: VoiceRoom[] = [
  { code: "PATIO", name: "Patio" },
  { code: "MUSICA", name: "Music" },
];

describe("findRoom", () => {
  it("finds by code and by name, case- and accent-insensitive", () => {
    assert.equal(findRoom(rooms, "musica")?.code, "MUSICA");
    assert.equal(findRoom(rooms, "Music")?.code, "MUSICA");
    assert.equal(findRoom(rooms, " patio ")?.code, "PATIO");
    assert.equal(findRoom(rooms, "PATIO")?.code, "PATIO");
    assert.equal(findRoom(rooms, "VARANDA"), null);
    assert.equal(findRoom(rooms, ""), null);
  });

  it("lists the rooms for the error message", () => {
    assert.equal(listRooms(rooms), "PATIO (Patio), MUSICA (Music)");
    assert.equal(listRooms([]), "none");
  });
});

describe("candidateRooms", () => {
  it("returns the try order: caller, current, fixed, channel", () => {
    assert.deepEqual(
      candidateRooms({
        rooms,
        callerVoice: "musica",
        preferred: ["PATIO", "MUSICA"],
        origin: "MUSICA",
      }).map((room) => room.code),
      ["MUSICA", "PATIO"],
    );
  });

  it("ignores non-unlocked room and does not repeat the same room", () => {
    assert.deepEqual(
      candidateRooms({
        rooms,
        callerVoice: "VARANDA",
        preferred: [null, "PATIO", "patio"],
        origin: "Patio",
      }).map((room) => room.code),
      ["PATIO"],
    );
  });

  it("with a single unlocked room, it is the candidate", () => {
    assert.deepEqual(
      candidateRooms({ rooms: [rooms[1]!]!, origin: "GERAL" }).map((r) => r.code),
      ["MUSICA"],
    );
  });

  it("no hint at all and more than one room, no candidate", () => {
    assert.deepEqual(
      candidateRooms({ rooms, preferred: ["VARANDA"], origin: "GERAL" }),
      [],
    );
  });
});

describe("chooseRoom", () => {
  it("what the command asked for beats everything", () => {
    assert.deepEqual(
      chooseRoom({ rooms, requested: "musica", preferred: ["PATIO"], origin: "PATIO" }),
      { code: "MUSICA" },
    );
  });

  it("requested room that is not unlocked becomes error with the list", () => {
    const choice = chooseRoom({ rooms, requested: "VARANDA", origin: "PATIO" });
    assert.ok("error" in choice);
    assert.match(choice.error, /VARANDA/);
    assert.match(choice.error, /PATIO/);
  });

  it("the caller's voice room beats the current room and VERTICE_CHANNEL", () => {
    assert.deepEqual(
      chooseRoom({
        rooms,
        callerVoice: "musica",
        preferred: ["PATIO", "PATIO"],
        origin: "PATIO",
      }),
      { code: "MUSICA" },
    );
  });

  it("the command's request beats the caller's room", () => {
    assert.deepEqual(
      chooseRoom({ rooms, requested: "PATIO", callerVoice: "MUSICA", origin: "MUSICA" }),
      { code: "PATIO" },
    );
  });

  it("caller's room that is not unlocked is ignored", () => {
    assert.deepEqual(
      chooseRoom({
        rooms,
        callerVoice: "VARANDA",
        preferred: ["MUSICA"],
        origin: "PATIO",
      }),
      { code: "MUSICA" },
    );
  });

  it("VERTICE_CHANNEL that does not exist is ignored, not broken", () => {
    assert.deepEqual(
      chooseRoom({ rooms, preferred: ["VARANDA"], origin: "PATIO" }),
      { code: "PATIO" },
    );
  });

  it("no unlocked room, teaches how to unlock it in the panel", () => {
    const choice = chooseRoom({ rooms: [], origin: "PATIO" });
    assert.ok("error" in choice);
    assert.match(choice.error, /unlocked/);
    assert.match(choice.error, /voice channels/);
  });
});

// The wildcard `*`: the panel unlocked all rooms, including ones born after
// the connection - the list is a snapshot of the moment, not the rule.
const withWildcard: VoiceRoom[] = [
  { code: "PATIO", name: "Patio" },
  { code: "ESTUDIO", name: "Studio" },
  { code: "*", name: "*" },
];

describe("voice wildcard", () => {
  it("recognizes the wildcard and does not show it as a room", () => {
    assert.equal(hasWildcard(withWildcard), true);
    assert.equal(hasWildcard(rooms), false);
    assert.equal(listRooms(withWildcard), "PATIO (Patio), ESTUDIO (Studio), all rooms");
  });

  it("room born after connection is still a candidate (text channel)", () => {
    assert.deepEqual(
      chooseRoom({ rooms: withWildcard, origin: "MUSICA" }),
      { code: "MUSICA" },
    );
  });

  it("the caller's voice room counts even outside the list", () => {
    assert.deepEqual(
      chooseRoom({ rooms: withWildcard, callerVoice: "NOVA", origin: "GERAL" }),
      { code: "NOVA" },
    );
  });

  it("the command's request counts even outside the list", () => {
    assert.deepEqual(
      chooseRoom({ rooms: withWildcard, requested: "sala2", origin: "GERAL" }),
      { code: "SALA2" },
    );
  });

  it("name with spaces or accents does not become code: still error", () => {
    const choice = chooseRoom({
      rooms: withWildcard,
      requested: "Music ao vivo",
      origin: "GERAL",
    });
    assert.ok("error" in choice);
    assert.match(choice.error, /all rooms/);
  });

  it("`*` never enters the candidate queue", () => {
    // Nothing at all, the queue is empty - and in no case does `*` appear.
    assert.deepEqual(candidateRooms({ rooms: withWildcard, origin: "" }), []);
    assert.deepEqual(
      candidateRooms({ rooms: withWildcard, origin: "GERAL" }).map((room) => room.code),
      ["GERAL"],
    );
    assert.deepEqual(
      candidateRooms({ rooms: withWildcard, callerVoice: "MUSICA", origin: "PATIO" }).map(
        (room) => room.code,
      ),
      ["MUSICA", "PATIO"],
    );
  });

  it("the scan puts the text channel room first, even outside the list", () => {
    assert.deepEqual(
      roomsToScan({ rooms: withWildcard, origin: "MUSICA" }).map((r) => r.code),
      ["MUSICA", "PATIO", "ESTUDIO"],
    );
    assert.deepEqual(
      roomsToScan({ rooms: withWildcard, origin: "GERAL" }).map((r) => r.code),
      ["GERAL", "PATIO", "ESTUDIO"],
    );
  });

  it("without wildcard, nothing changes: what is not in the list is not a room", () => {
    assert.deepEqual(candidateRooms({ rooms, origin: "VARANDA" }), []);
    assert.deepEqual(roomsToScan({ rooms, origin: "VARANDA" }).map((r) => r.code), [
      "PATIO",
      "MUSICA",
    ]);
    const choice = chooseRoom({ rooms, requested: "VARANDA", origin: "PATIO" });
    assert.ok("error" in choice);
    assert.match(choice.error, /no room/);
  });
});
