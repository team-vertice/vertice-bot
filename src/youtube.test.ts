// Leitura do link: é o único pedaço do YouTube que dá para testar sem rede.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extrair } from "./youtube.ts";

describe("extrair", () => {
  it("acha o vídeo em todas as formas de link", () => {
    const id = "dQw4w9WgXcQ";
    assert.deepEqual(extrair(`https://www.youtube.com/watch?v=${id}`), { video: id });
    assert.deepEqual(extrair(`https://youtu.be/${id}`), { video: id });
    assert.deepEqual(extrair(`https://www.youtube.com/shorts/${id}`), { video: id });
    assert.deepEqual(extrair(`https://www.youtube.com/live/${id}?feature=share`), { video: id });
    assert.deepEqual(extrair(`https://www.youtube.com/embed/${id}`), { video: id });
    assert.deepEqual(extrair(`https://music.youtube.com/watch?v=${id}&list=RDAMVM`), {
      playlist: "RDAMVM",
    });
  });

  it("aceita o id solto e o link com playlist", () => {
    assert.deepEqual(extrair("dQw4w9WgXcQ"), { video: "dQw4w9WgXcQ" });
    assert.deepEqual(extrair("https://www.youtube.com/playlist?list=PL123"), {
      playlist: "PL123",
    });
  });

  it("recusa o que não é link do YouTube", () => {
    assert.deepEqual(extrair(""), {});
    assert.deepEqual(extrair("   "), {});
    assert.deepEqual(extrair("olha esse vídeo"), {});
    assert.deepEqual(extrair("https://example.com/watch?v=dQw4w9WgXcQ"), { video: "dQw4w9WgXcQ" });
  });
});
