// Quem manda áudio para a track do bot: fila, pausa e o ritmo de 10 ms.
//
// A fonte do transporte (`RTCAudioSource` do wrtc) só aceita blocos de 480
// amostras em 48 kHz. O relógio manda o ritmo (o `setInterval(10)` atrasa ~0,7%);
// enquanto não há áudio — carregando, pausado ou fila vazia tocando o silêncio
// da vez — a track continua recebendo quadros, então a conexão não fica muda.
import type { Readable } from "node:stream";
import type { Faixa } from "./youtube.ts";

interface DadosDoQuadro {
  samples: Int16Array;
  sampleRate: number;
  bitsPerSample: number;
  channelCount: number;
  numberOfFrames: number;
}

interface FonteComDados {
  onData(dados: DadosDoQuadro): void;
}

interface FonteDeAudio {
  createTrack(): unknown;
}

/** O que o tocador precisa do YouTube: abrir o áudio de uma faixa. */
export interface FonteDeFaixas {
  abrir(
    id: string,
    aoFalhar?: (erro: Error) => void,
  ): Promise<{ pcm: Readable; parar: () => void }>;
}

const TAXA_AMOSTRAGEM = 48_000;
const AMOSTRAS_POR_QUADRO = 480;
const BYTES_POR_QUADRO = AMOSTRAS_POR_QUADRO * 2;
const MS_POR_QUADRO = 10;
/** 100 ms de folga: acima disso o `pause()` segura o ffmpeg (e o download). */
const LIMITE_BUFFER = BYTES_POR_QUADRO * 10;
/** Tetos para um travamento não virar rajada de áudio velho. */
const MAX_QUADROS_POR_TIQUE = 10;
const MAX_ATRASO_QUADROS = 100;

const SILENCIO = Buffer.alloc(BYTES_POR_QUADRO);

export type EstadoDoTocador = "parado" | "carregando" | "tocando" | "pausado";

export interface OpcoesDoTocador {
  /** A fonte do transporte: a mesma que criou a track publicada na voz. */
  fonte: FonteDeAudio;
  youtube: FonteDeFaixas;
  log?: (linha: string) => void;
  /** Uma faixa falhou (privada, removida, sem áudio…): a fila segue. */
  aoFalhar?: (faixa: Faixa, erro: Error) => void;
  /** A fila acabou. */
  aoEsvaziar?: () => void;
}

export class Tocador {
  readonly #fonte: FonteComDados;
  readonly #youtube: FonteDeFaixas;
  readonly #log: (linha: string) => void;
  readonly #aoFalhar: (faixa: Faixa, erro: Error) => void;
  readonly #aoEsvaziar: () => void;

  #fila: Faixa[] = [];
  #atual: Faixa | null = null;
  #pcm: Readable | null = null;
  #pararPcm: (() => void) | null = null;
  #pendente = Buffer.alloc(0);
  #fim = false;
  #pausado = false;
  #carregando = false;
  #timer: ReturnType<typeof setInterval> | null = null;
  #inicio = 0;
  #quadros = 0;
  /** Invalida cargas em voo quando a faixa é trocada ou o player para. */
  #geracao = 0;

  constructor({
    fonte,
    youtube,
    log,
    aoFalhar,
    aoEsvaziar,
  }: OpcoesDoTocador) {
    this.#fonte = fonte as FonteDeAudio & FonteComDados;
    this.#youtube = youtube;
    this.#log = log ?? (() => {});
    this.#aoFalhar = aoFalhar ?? (() => {});
    this.#aoEsvaziar = aoEsvaziar ?? (() => {});
  }

  get estado(): EstadoDoTocador {
    if (!this.#atual) return "parado";
    if (this.#pausado) return "pausado";
    if (this.#carregando) return "carregando";
    return "tocando";
  }

  get atual(): Faixa | null {
    return this.#atual;
  }

  /** O que vem depois da atual (a atual não entra aqui). */
  get proximas(): readonly Faixa[] {
    return [...this.#fila];
  }

  /** Põe faixas no fim da fila; se nada está tocando, começa já. */
  enfileirar(faixas: readonly Faixa[]): void {
    if (!faixas.length) return;
    this.#fila.push(...faixas);
    if (!this.#atual && !this.#carregando) void this.#proxima();
  }

  /** `true` se havia o que pausar. */
  pausar(): boolean {
    const estado = this.estado;
    if (estado !== "tocando" && estado !== "carregando") return false;
    this.#pausado = true;
    this.#log(`pausado: ${this.#atual?.titulo ?? "?"}`);
    return true;
  }

  /** `true` se estava pausado. */
  retomar(): boolean {
    if (this.estado !== "pausado") return false;
    this.#pausado = false;
    this.#log(`retomando: ${this.#atual?.titulo ?? "?"}`);
    return true;
  }

  /** Para a faixa atual e esvazia a fila. */
  parar(): void {
    this.#geracao += 1;
    this.#fecharFaixa();
    this.#fila = [];
    this.#atual = null;
    this.#pausado = false;
    this.#carregando = false;
    this.#desligar();
  }

  #fecharFaixa(): void {
    this.#pararPcm?.();
    this.#pararPcm = null;
    this.#pcm = null;
    this.#pendente = Buffer.alloc(0);
    this.#fim = false;
  }

  async #proxima(): Promise<void> {
    const faixa = this.#fila.shift();
    if (!faixa) {
      this.#fecharFaixa();
      this.#atual = null;
      this.#desligar();
      this.#aoEsvaziar();
      return;
    }
    const geracao = (this.#geracao += 1);
    this.#fecharFaixa();
    this.#atual = faixa;
    this.#carregando = true;
    this.#pausado = false;
    this.#ligar();
    this.#log(`carregando: ${faixa.titulo}`);
    try {
      const { pcm, parar } = await this.#youtube.abrir(faixa.id, (erro) => {
        if (geracao === this.#geracao) this.#aoFalhar(faixa, erro);
      });
      if (geracao !== this.#geracao) {
        parar();
        return;
      }
      this.#pcm = pcm;
      this.#pararPcm = parar;
      pcm.on("data", (dados: Buffer) => {
        this.#pendente = Buffer.concat([this.#pendente, dados]);
        if (this.#pendente.length >= LIMITE_BUFFER) pcm.pause();
      });
      pcm.on("close", () => {
        if (geracao === this.#geracao) this.#fim = true;
      });
      this.#carregando = false;
      this.#log(`tocando: ${faixa.titulo}`);
    } catch (erro) {
      if (geracao !== this.#geracao) return;
      this.#carregando = false;
      this.#aoFalhar(faixa, erro as Error);
      this.#atual = null;
      void this.#proxima();
    }
  }

  #ligar(): void {
    if (this.#timer) return;
    this.#inicio = performance.now();
    this.#quadros = 0;
    this.#timer = setInterval(() => this.#tique(), MS_POR_QUADRO);
    this.#timer.unref?.();
  }

  #desligar(): void {
    if (!this.#timer) return;
    clearInterval(this.#timer);
    this.#timer = null;
  }

  #tique(): void {
    const alvo = Math.floor((performance.now() - this.#inicio) / MS_POR_QUADRO) + 1;
    if (alvo - this.#quadros > MAX_ATRASO_QUADROS) this.#quadros = alvo - 1;
    const quantos = Math.min(alvo - this.#quadros, MAX_QUADROS_POR_TIQUE);
    for (let i = 0; i < quantos; i += 1) {
      this.#enviarQuadro();
      this.#quadros += 1;
    }
  }

  /** Um quadro de 10 ms: do buffer da faixa ou de silêncio (pausa/fila vazia). */
  #enviarQuadro(): void {
    let quadro = SILENCIO;
    if (!this.#pausado && this.#pendente.length >= BYTES_POR_QUADRO) {
      quadro = this.#pendente.subarray(0, BYTES_POR_QUADRO);
      this.#pendente = this.#pendente.subarray(BYTES_POR_QUADRO);
    } else if (!this.#pausado && this.#fim && this.#pendente.length > 0) {
      // Último pedaço incompleto: completa com silêncio em vez de descartar.
      quadro = Buffer.alloc(BYTES_POR_QUADRO);
      this.#pendente.copy(quadro);
      this.#pendente = Buffer.alloc(0);
    }

    const amostras = new Int16Array(AMOSTRAS_POR_QUADRO);
    for (let i = 0; i < AMOSTRAS_POR_QUADRO; i += 1) {
      amostras[i] = quadro.readInt16LE(i * 2);
    }
    this.#fonte.onData({
      samples: amostras,
      sampleRate: TAXA_AMOSTRAGEM,
      bitsPerSample: 16,
      channelCount: 1,
      numberOfFrames: AMOSTRAS_POR_QUADRO,
    });

    if (this.#pcm?.isPaused() && this.#pendente.length < LIMITE_BUFFER / 2) {
      this.#pcm.resume();
    }
    // Faixa terminou (o ffmpeg fechou e o buffer secou): passa para a próxima.
    if (!this.#pausado && this.#fim && this.#pendente.length === 0 && !this.#carregando) {
      void this.#proxima();
    }
  }
}
