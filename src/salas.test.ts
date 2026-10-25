// A escolha da sala de voz, sem rede e sem bot.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { acharSala, escolherSala, listarSalas, type SalaDeVoz } from "./salas.ts";

const salas: SalaDeVoz[] = [
  { code: "PATIO", nome: "Pátio" },
  { code: "MUSICA", nome: "Música" },
];

describe("acharSala", () => {
  it("acha por código e por nome, sem caixa e sem acento", () => {
    assert.equal(acharSala(salas, "musica")?.code, "MUSICA");
    assert.equal(acharSala(salas, "Música")?.code, "MUSICA");
    assert.equal(acharSala(salas, " patio ")?.code, "PATIO");
    assert.equal(acharSala(salas, "PÁTIO")?.code, "PATIO");
    assert.equal(acharSala(salas, "VARANDA"), null);
    assert.equal(acharSala(salas, ""), null);
  });

  it("lista as salas para a mensagem de erro", () => {
    assert.equal(listarSalas(salas), "PATIO (Pátio), MUSICA (Música)");
    assert.equal(listarSalas([]), "nenhuma");
  });
});

describe("escolherSala", () => {
  it("o que o comando pediu ganha de tudo", () => {
    assert.deepEqual(
      escolherSala({ salas, pedida: "musica", preferidas: ["PATIO"], origem: "PATIO" }),
      { code: "MUSICA" },
    );
  });

  it("sala pedida que não está liberada vira erro com a lista", () => {
    const escolha = escolherSala({ salas, pedida: "VARANDA", origem: "PATIO" });
    assert.ok("erro" in escolha);
    assert.match(escolha.erro, /VARANDA/);
    assert.match(escolha.erro, /PATIO/);
  });

  it("a sala de voz de quem chamou ganha da sala atual e do VERTICE_CANAL", () => {
    assert.deepEqual(
      escolherSala({
        salas,
        autorVoz: "musica",
        preferidas: ["PATIO", "PATIO"],
        origem: "PATIO",
      }),
      { code: "MUSICA" },
    );
  });

  it("o que o comando pediu ganha da sala de quem chamou", () => {
    assert.deepEqual(
      escolherSala({ salas, pedida: "PATIO", autorVoz: "MUSICA", origem: "MUSICA" }),
      { code: "PATIO" },
    );
  });

  it("sala de quem chamou que não está liberada é ignorada", () => {
    assert.deepEqual(
      escolherSala({
        salas,
        autorVoz: "VARANDA",
        preferidas: ["MUSICA"],
        origem: "PATIO",
      }),
      { code: "MUSICA" },
    );
  });

  it("sem ninguém na voz (autorVoz nulo), a ordem antiga continua", () => {
    assert.deepEqual(
      escolherSala({ salas, autorVoz: null, preferidas: ["PATIO"], origem: "MUSICA" }),
      { code: "PATIO" },
    );
  });

  it("sem pedido, a sala atual ganha do VERTICE_CANAL", () => {
    assert.deepEqual(
      escolherSala({ salas, preferidas: ["MUSICA", "PATIO"], origem: "PATIO" }),
      { code: "MUSICA" },
    );
  });

  it("sem pedido nem sala atual, o VERTICE_CANAL decide", () => {
    assert.deepEqual(
      escolherSala({ salas, preferidas: [null, "PATIO"], origem: "MUSICA" }),
      { code: "PATIO" },
    );
  });

  it("sem nada fixo, usa a sala de mesmo código do canal de texto", () => {
    assert.deepEqual(escolherSala({ salas, origem: "Musica" }), { code: "MUSICA" });
  });

  it("com uma única sala liberada, é ela", () => {
    assert.deepEqual(
      escolherSala({ salas: [salas[1]!], origem: "GERAL" }),
      { code: "MUSICA" },
    );
  });

  it("sem como decidir, ensina a pedir a sala", () => {
    const escolha = escolherSala({ salas, origem: "GERAL" });
    assert.ok("erro" in escolha);
    assert.match(escolha.erro, /!play <link> PATIO/);
    assert.match(escolha.erro, /MUSICA/);
  });

  it("VERTICE_CANAL que não existe é ignorado, não quebra", () => {
    assert.deepEqual(
      escolherSala({ salas, preferidas: ["VARANDA"], origem: "PATIO" }),
      { code: "PATIO" },
    );
  });

  it("sem salas liberadas, avisa que não tenho nenhuma", () => {
    const escolha = escolherSala({ salas: [], origem: "PATIO" });
    assert.ok("erro" in escolha);
    assert.match(escolha.erro, /nenhuma/);
  });
});
