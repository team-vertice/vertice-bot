// Link parsing: the only YouTube piece testable without network.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extract } from "./youtube.ts";

describe("extract", () => {
  it("finds the video in all YouTube link shapes", () => {
    const id = "dQw4w9WgXcQ";
    assert.deepEqual(extract(`https://www.youtube.com/watch?v=${id}`), { video: id });
    assert.deepEqual(extract(`https://youtu.be/${id}`), { video: id });
    assert.deepEqual(extract(`https://www.youtube.com/shorts/${id}`), { video: id });
    assert.deepEqual(extract(`https://www.youtube.com/live/${id}?feature=share`), { video: id });
    assert.deepEqual(extract(`https://www.youtube.com/embed/${id}`), { video: id });
    assert.deepEqual(extract(`https://music.youtube.com/watch?v=${id}&list=RDAMVM`), {
      video: id,
      playlist: "RDAMVM",
    });
  });

  it("accepts a standalone id and a link with playlist", () => {
    assert.deepEqual(extract("dQw4w9WgXcQ"), { video: "dQw4w9WgXcQ" });
    assert.deepEqual(extract("https://www.youtube.com/playlist?list=PL123"), {
      playlist: "PL123",
    });
  });

  it("rejects something that is not a YouTube link", () => {
    assert.deepEqual(extract(""), {});
    assert.deepEqual(extract("   "), {});
    assert.deepEqual(extract("vejo esse video"), {});
    assert.deepEqual(extract("https://example.com/watch?v=dQw4w9WgXcQ"), { video: "dQw4w9WgXcQ" });
  });
});
