// Como o bot lê um comando, sem rede e sem bot.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { comandoEm, separarPlay, semMencao } from "./comandos.ts";

const acoes = ["play", "pause", "resume", "playlist", "entrar", "sair"];

describe("comandoEm", () => {
  it("lê com prefixo, com barra e sem prefixo", () => {
    assert.deepEqual(comandoEm("play https://youtu.be/x", acoes), {
      nome: "play",
      resto: "https://youtu.be/x",
    });
    assert.deepEqual(comandoEm("!play https://youtu.be/x", acoes), {
      nome: "play",
      resto: "https://youtu.be/x",
    });
    assert.deepEqual(comandoEm("/play https://youtu.be/x", acoes), {
      nome: "play",
      resto: "https://youtu.be/x",
    });
  });

  it("não confunde `playlist` com `play`", () => {
    assert.equal(comandoEm("!playlist", acoes)?.nome, "playlist");
    assert.equal(comandoEm("playlist", acoes)?.resto, "");
  });

  it("acha o comando depois de uma menção com espaço no nome", () => {
    const texto = semMencao("@Música do Pátio play https://youtu.be/x");
    assert.deepEqual(comandoEm(texto, acoes), {
      nome: "play",
      resto: "https://youtu.be/x",
    });
  });

  it("ignora conversa que não é comando", () => {
    assert.equal(comandoEm("oi, tudo bem?", acoes), null);
    assert.equal(comandoEm("", acoes), null);
    assert.equal(comandoEm("quero ouvir uma música", acoes), null);
  });

  it("não aceita comando no meio de uma frase longa", () => {
    assert.equal(comandoEm("uma frase bem longa com play no meio", acoes), null);
  });
});

describe("semMencao", () => {
  it("tira um ou vários `@` do começo", () => {
    assert.equal(semMencao("@bot play x"), "play x");
    assert.equal(semMencao("@bot @outro play x"), "play x");
    assert.equal(semMencao("play x"), "play x");
    assert.equal(semMencao("  @bot   play x  "), "play x");
  });
});

describe("separarPlay", () => {
  const salas = new Set(["patio", "musica"]);
  const ehSala = (token: string) => salas.has(token.toLowerCase());

  it("só o link, sem sala", () => {
    assert.deepEqual(separarPlay("https://youtu.be/dQw4w9WgXcQ", ehSala), {
      pedido: "https://youtu.be/dQw4w9WgXcQ",
    });
  });

  it("link com a sala no fim", () => {
    assert.deepEqual(separarPlay("https://youtu.be/dQw4w9WgXcQ patIO", ehSala), {
      pedido: "https://youtu.be/dQw4w9WgXcQ",
      sala: "patIO",
    });
  });

  it("termo de busca com espaços continua inteiro", () => {
    assert.deepEqual(separarPlay("legião urbana tempo perdido", ehSala), {
      pedido: "legião urbana tempo perdido",
    });
  });

  it("termo com a sala no fim tira só a sala", () => {
    assert.deepEqual(separarPlay("legião urbana MUSICA", ehSala), {
      pedido: "legião urbana",
      sala: "MUSICA",
    });
  });

  it("palavra que não é sala fica no termo", () => {
    assert.deepEqual(separarPlay("musica do pátio", ehSala), {
      pedido: "musica do pátio",
    });
  });

  it("vazio não vira pedido", () => {
    assert.deepEqual(separarPlay("   ", ehSala), { pedido: "" });
  });

  // Curinga: sala criada depois da conexão não está na lista, mas o código vale.
  const ehCodigo = (token: string) => /^[A-Za-z0-9_-]{1,8}$/.test(token);

  it("com curinga, o código no fim de um link vale como sala", () => {
    assert.deepEqual(
      separarPlay("https://youtu.be/dQw4w9WgXcQ NOVA", ehSala, ehCodigo),
      { pedido: "https://youtu.be/dQw4w9WgXcQ", sala: "NOVA" },
    );
  });

  it("com curinga, busca por termo continua inteira", () => {
    assert.deepEqual(separarPlay("legião urbana", ehSala, ehCodigo), {
      pedido: "legião urbana",
    });
    assert.deepEqual(separarPlay("legião urbana tempo", ehSala, ehCodigo), {
      pedido: "legião urbana tempo",
    });
  });
});
