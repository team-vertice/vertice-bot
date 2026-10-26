// A escolha da sala de voz, sem rede e sem bot.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  acharSala,
  escolherSala,
  listarSalas,
  salasCandidatas,
  salasParaProcurar,
  temCuringa,
  type SalaDeVoz,
} from "./salas.ts";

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

describe("salasCandidatas", () => {
  it("devolve a ordem de tentativa: quem chamou, atual, fixa, canal", () => {
    assert.deepEqual(
      salasCandidatas({
        salas,
        autorVoz: "musica",
        preferidas: ["PATIO", "MUSICA"],
        origem: "MUSICA",
      }).map((sala) => sala.code),
      ["MUSICA", "PATIO"],
    );
  });

  it("ignora sala não liberada e não repete a mesma sala", () => {
    assert.deepEqual(
      salasCandidatas({
        salas,
        autorVoz: "VARANDA",
        preferidas: [null, "PATIO", "patio"],
        origem: "Pátio",
      }).map((sala) => sala.code),
      ["PATIO"],
    );
  });

  it("com uma única sala liberada, ela é a candidata", () => {
    assert.deepEqual(
      salasCandidatas({ salas: [salas[1]!], origem: "GERAL" }).map((s) => s.code),
      ["MUSICA"],
    );
  });

  it("sem pista nenhuma e mais de uma sala, não há candidata", () => {
    assert.deepEqual(
      salasCandidatas({ salas, preferidas: ["VARANDA"], origem: "GERAL" }),
      [],
    );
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

// O curinga `*`: o painel liberou todas as salas, inclusive as que nascerem
// depois da conexão — a lista é a foto do momento, não a regra.
const comCuringa: SalaDeVoz[] = [
  { code: "PATIO", nome: "Pátio" },
  { code: "ESTUDIO", nome: "Estúdio" },
  { code: "*", nome: "*" },
];

describe("curinga de voz", () => {
  it("reconhece o curinga e não o mostra como sala", () => {
    assert.equal(temCuringa(comCuringa), true);
    assert.equal(temCuringa(salas), false);
    assert.equal(listarSalas(comCuringa), "PATIO (Pátio), ESTUDIO (Estúdio), todas as salas");
  });

  it("sala criada depois da conexão ainda é candidata (canal de texto)", () => {
    assert.deepEqual(
      escolherSala({ salas: comCuringa, origem: "MUSICA" }),
      { code: "MUSICA" },
    );
  });

  it("a sala de voz de quem chamou vale mesmo fora da lista", () => {
    assert.deepEqual(
      escolherSala({ salas: comCuringa, autorVoz: "NOVA", origem: "GERAL" }),
      { code: "NOVA" },
    );
  });

  it("o que o comando pediu vale mesmo fora da lista", () => {
    assert.deepEqual(
      escolherSala({ salas: comCuringa, pedida: "sala2", origem: "GERAL" }),
      { code: "SALA2" },
    );
  });

  it("nome com espaço ou acento não vira código: continua erro", () => {
    const escolha = escolherSala({
      salas: comCuringa,
      pedida: "Música ao vivo",
      origem: "GERAL",
    });
    assert.ok("erro" in escolha);
    assert.match(escolha.erro, /todas as salas/);
  });

  it("o `*` nunca entra na fila de tentativas", () => {
    // Sem pista nenhuma, a fila é vazia — e em nenhum caso o `*` aparece nela.
    assert.deepEqual(salasCandidatas({ salas: comCuringa, origem: "" }), []);
    assert.deepEqual(
      salasCandidatas({ salas: comCuringa, origem: "GERAL" }).map((sala) => sala.code),
      ["GERAL"],
    );
    assert.deepEqual(
      salasCandidatas({ salas: comCuringa, autorVoz: "MUSICA", origem: "PATIO" }).map(
        (sala) => sala.code,
      ),
      ["MUSICA", "PATIO"],
    );
  });

  it("a varredura põe a sala do canal na frente, mesmo fora da lista", () => {
    assert.deepEqual(
      salasParaProcurar({ salas: comCuringa, origem: "MUSICA" }).map((s) => s.code),
      ["MUSICA", "PATIO", "ESTUDIO"],
    );
    assert.deepEqual(
      salasParaProcurar({ salas: comCuringa, origem: "GERAL" }).map((s) => s.code),
      ["GERAL", "PATIO", "ESTUDIO"],
    );
  });

  it("sem curinga, nada muda: o que não está na lista não é sala", () => {
    assert.deepEqual(salasCandidatas({ salas, origem: "VARANDA" }), []);
    assert.deepEqual(salasParaProcurar({ salas, origem: "VARANDA" }).map((s) => s.code), [
      "PATIO",
      "MUSICA",
    ]);
    const escolha = escolherSala({ salas, pedida: "VARANDA", origem: "PATIO" });
    assert.ok("erro" in escolha);
    assert.match(escolha.erro, /não tenho a sala de voz/);
  });
});
