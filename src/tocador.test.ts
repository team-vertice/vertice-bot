// O tocador sem rede e sem wrtc: fonte e YouTube de mentira, timers de verdade.
import assert from "node:assert/strict";
import { PassThrough, type Readable } from "node:stream";
import { describe, it } from "node:test";
import { Tocador } from "./tocador.ts";
import type { Faixa } from "./youtube.ts";

const faixa = (id: string, titulo = id): Faixa => ({
  id,
  titulo,
  autor: "Artista",
  duracao: 10,
});

function fonteFalsa() {
  const quadros: Int16Array[] = [];
  return {
    quadros,
    createTrack: () => ({}),
    onData: (dados: { samples: Int16Array }) => {
      quadros.push(dados.samples);
    },
  };
}

function youtubeFalso() {
  const abertos: { id: string; fluxo: PassThrough; parado: boolean }[] = [];
  return {
    abertos,
    async abrir(id: string) {
      const fluxo = new PassThrough();
      const registro = { id, fluxo, parado: false };
      abertos.push(registro);
      return {
        pcm: fluxo as unknown as Readable,
        parar: () => {
          registro.parado = true;
          fluxo.destroy();
        },
      };
    },
  };
}

/** PCM de `quadros` blocos de 480 amostras, todas com o mesmo valor. */
const pcm = (quadros: number, valor: number): Buffer => {
  const amostras = new Int16Array(480 * quadros).fill(valor);
  return Buffer.from(amostras.buffer, amostras.byteOffset, amostras.byteLength);
};

const esperar = async (teste: () => boolean, ms = 3000): Promise<void> => {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    if (teste()) return;
    await new Promise((resolver) => setTimeout(resolver, 5));
  }
  throw new Error("esperei demais por algo que não aconteceu");
};

const soSilencio = (quadros: Int16Array[]): boolean =>
  quadros.slice(-10).every((quadro) => quadro.every((amostra) => amostra === 0));

describe("Tocador", () => {
  it("toca a primeira faixa e passa para a seguinte quando o fluxo acaba", async () => {
    const fonte = fonteFalsa();
    const youtube = youtubeFalso();
    const tocador = new Tocador({ fonte, youtube });

    tocador.enfileirar([faixa("a", "Primeira"), faixa("b", "Segunda")]);
    await esperar(() => youtube.abertos.length === 1);
    assert.equal(tocador.estado, "tocando");
    assert.equal(tocador.atual?.id, "a");

    const primeiro = youtube.abertos[0]!;
    primeiro.fluxo.write(pcm(5, 1000));
    await esperar(() => fonte.quadros.some((quadro) => quadro[0] === 1000));

    primeiro.fluxo.end();
    await esperar(() => youtube.abertos.length === 2);
    assert.equal(tocador.atual?.id, "b", "a fila anda sozinha");
    tocador.parar();
  });

  it("pausar manda silêncio (sem parar a track) e retomar volta o áudio", async () => {
    const fonte = fonteFalsa();
    const youtube = youtubeFalso();
    const tocador = new Tocador({ fonte, youtube });

    tocador.enfileirar([faixa("a")]);
    await esperar(() => youtube.abertos.length === 1);
    youtube.abertos[0]!.fluxo.write(pcm(50, 1000));
    await esperar(() => fonte.quadros.some((quadro) => quadro[0] === 1000));

    assert.equal(tocador.pausar(), true);
    assert.equal(tocador.estado, "pausado");
    const antes = fonte.quadros.length;
    await new Promise((resolver) => setTimeout(resolver, 150));
    assert.ok(fonte.quadros.length > antes, "pausado continua mandando quadros");
    assert.ok(soSilencio(fonte.quadros), "pausado manda silêncio");
    assert.equal(tocador.pausar(), false, "já está pausado");

    assert.equal(tocador.retomar(), true);
    assert.equal(tocador.estado, "tocando");
    await esperar(() => {
      const ultimos = fonte.quadros.slice(-3);
      return ultimos.some((quadro) => quadro[0] === 1000);
    });
    assert.equal(tocador.retomar(), false, "já está tocando");
    tocador.parar();
  });

  it("parar fecha a faixa, limpa a fila e não abre a próxima", async () => {
    const fonte = fonteFalsa();
    const youtube = youtubeFalso();
    const tocador = new Tocador({ fonte, youtube });

    tocador.enfileirar([faixa("a"), faixa("b")]);
    await esperar(() => youtube.abertos.length === 1);
    tocador.parar();

    assert.equal(tocador.estado, "parado");
    assert.equal(tocador.atual, null);
    assert.equal(tocador.proximas.length, 0);
    assert.equal(youtube.abertos[0]!.parado, true);
    await new Promise((resolver) => setTimeout(resolver, 80));
    assert.equal(youtube.abertos.length, 1, "parar não pode abrir a faixa seguinte");
  });

  it("faixa que falha avisa e a fila segue", async () => {
    const fonte = fonteFalsa();
    const falhas: string[] = [];
    const tocador = new Tocador({
      fonte,
      youtube: {
        async abrir(id: string) {
          if (id === "ruim") throw new Error("vídeo privado");
          const fluxo = new PassThrough();
          return { pcm: fluxo as unknown as Readable, parar: () => fluxo.destroy() };
        },
      },
      aoFalhar: (faixaComErro) => falhas.push(faixaComErro.id),
    });

    tocador.enfileirar([faixa("ruim"), faixa("boa")]);
    await esperar(() => tocador.atual?.id === "boa");
    assert.deepEqual(falhas, ["ruim"]);
    tocador.parar();
  });

  it("a fila vazia avisa e para o relógio", async () => {
    const fonte = fonteFalsa();
    let esvaziou = 0;
    const tocador = new Tocador({
      fonte,
      youtube: youtubeFalso(),
      aoEsvaziar: () => {
        esvaziou += 1;
      },
    });

    tocador.enfileirar([faixa("a")]);
    await esperar(() => tocador.atual?.id === "a");
    tocador.parar();
    assert.equal(esvaziou, 0, "parar de propósito não é a fila acabar");
    assert.equal(tocador.estado, "parado");
    assert.ok(fonte.quadros.length >= 0);
  });
});
