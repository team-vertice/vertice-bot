// YouTube como fonte de áudio do bot.
//
// O `youtubei.js` resolve o link (vídeo ou playlist) e entrega o áudio como um
// fluxo; o `ffmpeg` converte em PCM 48 kHz mono, que é o que o `RTCAudioSource`
// do wrtc aceita (blocos de 10 ms de 480 amostras).
import { spawn } from "node:child_process";
import { pipeline, Readable } from "node:stream";
import { Innertube, Log, YTNodes } from "youtubei.js";

// O parser do youtubei.js reclama — e despeja o JSON inteiro — de blocos que o
// bot nem usa (bilheteria de show, por exemplo). Só erro de verdade vai ao log.
Log.setLevel(Log.Level.ERROR);

export interface Faixa {
  /** O `v=` do link. */
  id: string;
  titulo: string;
  autor: string;
  /** Em segundos; `null` quando o YouTube não informa (ao vivo, por exemplo). */
  duracao: number | null;
}

export interface Resolvido {
  /** `busca` = o pedido não era link: o bot procurou e pegou o primeiro. */
  tipo: "video" | "playlist" | "busca";
  /** Nome do vídeo, da playlist ou o termo buscado, para a resposta no chat. */
  titulo: string;
  faixas: Faixa[];
}

const TAXA_AMOSTRAGEM = 48_000;
/**
 * O app do Vision Pro entrega a URL direta do áudio **e** o CDN entrega o
 * arquivo inteiro por `Range`. O cliente `WEB` (padrão) devolve os formatos sem
 * URL — o YouTube passou a exigir PO token — e o `IOS`/`ANDROID_VR` só servem os
 * primeiros ~2 MB: pedir o resto volta 403.
 */
const CLIENTE = "VISIONOS" as const;
/** Playlist grande: o bot pega a primeira página e para por aqui. */
const MAXIMO_DA_PLAYLIST = 50;
/** O CDN abre 403 em `Range` aberto; em blocos de 1 MB ele entrega tudo. */
const BLOCO_DE_DOWNLOAD = 1024 * 1024;

/**
 * Aceita `watch?v=`, `youtu.be/…`, `shorts/…`, `live/…`, `embed/…`, `list=` e
 * também o id do vídeo solto.
 */
export function extrair(link: string): { video?: string; playlist?: string } {
  const texto = link.trim();
  if (!texto) return {};
  const url = texto.startsWith("http") ? new URL(texto) : null;
  const lista = url?.searchParams.get("list");
  if (lista) return { playlist: lista };
  if (url) {
    const daRota = /^\/(?:shorts|live|embed)\/([\w-]{11})/.exec(url.pathname)?.[1];
    if (daRota) return { video: daRota };
    const doParametro = url.searchParams.get("v");
    if (doParametro) return { video: doParametro };
    if (url.hostname.endsWith("youtu.be")) {
      const id = url.pathname.slice(1, 12);
      if (id) return { video: id };
    }
    return {};
  }
  if (/^[\w-]{11}$/.test(texto)) return { video: texto };
  return {};
}

export interface OpcoesDoYouTube {
  log?: (linha: string) => void;
}

export class YouTube {
  readonly #log: (linha: string) => void;
  #cliente: Innertube | null = null;

  constructor({ log }: OpcoesDoYouTube = {}) {
    this.#log = log ?? (() => {});
  }

  /** O cliente do Innertube é caro de criar: um por processo, sob demanda. */
  async #yt(): Promise<Innertube> {
    if (!this.#cliente) {
      this.#cliente = await Innertube.create();
      this.#log("cliente pronto");
    }
    return this.#cliente;
  }

  /**
   * Link, id ou termo de busca. Termo livre pega o primeiro resultado de vídeo
   * (fora os ao vivo, que não têm duração nem fim).
   */
  async resolver(entrada: string): Promise<Resolvido> {
    const pedido = entrada.trim();
    const { video, playlist } = extrair(pedido);
    if (playlist) return this.#playlist(playlist);
    if (video) {
      if (pedido.startsWith("http")) return this.#video(video);
      // Um termo de 11 letras tem a cara de id de vídeo: se não abrir, é busca.
      try {
        return await this.#video(video);
      } catch {
        /* segue para a busca */
      }
    }
    if (!pedido) throw new Error("manda um link ou o nome de uma música");
    if (/^https?:\/\//i.test(pedido))
      throw new Error("esse link não parece do YouTube");
    const faixa = await this.#buscar(pedido);
    return { tipo: "busca", titulo: pedido, faixas: [faixa] };
  }

  async #buscar(termo: string): Promise<Faixa> {
    const yt = await this.#yt();
    const busca = await yt.search(termo, { type: "video" });
    const video = busca.results.find(
      (item): item is YTNodes.Video =>
        item instanceof YTNodes.Video && !item.is_live && Boolean(item.video_id),
    );
    if (!video) throw new Error(`nada encontrado para "${termo}"`);
    return {
      id: video.video_id,
      titulo: video.title.toString(),
      autor: video.author?.name ?? "",
      duracao: video.duration?.seconds ?? null,
    };
  }

  async #video(id: string): Promise<Resolvido> {
    const yt = await this.#yt();
    const basico = (await yt.getInfo(id, { client: CLIENTE })).basic_info;
    const faixa: Faixa = {
      id,
      titulo: basico.title ?? id,
      autor: basico.author ?? "",
      duracao: basico.duration ?? null,
    };
    return { tipo: "video", titulo: faixa.titulo, faixas: [faixa] };
  }

  async #playlist(id: string): Promise<Resolvido> {
    const yt = await this.#yt();
    const lista = await yt.getPlaylist(id);
    const faixas: Faixa[] = [];
    for (const item of lista.items) {
      const faixa = this.#daLista(item);
      if (faixa) faixas.push(faixa);
      if (faixas.length >= MAXIMO_DA_PLAYLIST) break;
    }
    if (!faixas.length)
      throw new Error("essa playlist não tem vídeos que o bot consiga tocar");
    return { tipo: "playlist", titulo: lista.info.title ?? id, faixas };
  }

  /**
   * O YouTube entrega a playlist em dois formatos: `LockupView` (o layout novo,
   * com o título e o autor na metadata) e o antigo `PlaylistVideo`.
   */
  #daLista(item: unknown): Faixa | null {
    if (item instanceof YTNodes.LockupView) {
      if (item.content_type !== "VIDEO" && item.content_type !== "SHORT") return null;
      const id = item.content_id;
      if (!id) return null;
      const autor =
        item.metadata?.metadata?.metadata_rows[0]?.metadata_parts?.[0]?.text?.toString() ?? "";
      return {
        id,
        titulo: item.metadata?.title?.toString() || id,
        autor,
        duracao: item.duration?.seconds ? item.duration.seconds : null,
      };
    }
    if (item instanceof YTNodes.PlaylistVideo) {
      if (!item.is_playable) return null;
      return {
        id: item.id,
        titulo: item.title.toString(),
        autor: item.author?.name ?? "",
        duracao: item.duration?.seconds ? item.duration.seconds : null,
      };
    }
    return null;
  }

  /**
   * Abre o áudio da faixa em PCM 48 kHz mono. O ffmpeg recebe os bytes do
   * YouTube pelo `stdin` e devolve PCM; o download anda em blocos de 1 MB, e a
   * pressão do `stdin` (parado quando ninguém consome o PCM) freia o download.
   */
  async abrir(
    id: string,
    aoFalhar?: (erro: Error) => void,
  ): Promise<{ pcm: Readable; parar: () => void }> {
    const yt = await this.#yt();
    const formato = await yt.getStreamingData(id, {
      type: "audio",
      quality: "best",
      client: CLIENTE,
    });
    const url = formato.url;
    if (!url) throw new Error("o YouTube não liberou o áudio desta faixa");
    const total = formato.content_length ?? 0;

    const ffmpeg = spawn(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        "pipe:0",
        "-vn",
        "-ac",
        "1",
        "-ar",
        String(TAXA_AMOSTRAGEM),
        "-f",
        "s16le",
        "pipe:1",
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );

    let erroSaida = "";
    let parado = false;

    ffmpeg.stderr.on("data", (dados: Buffer) => {
      erroSaida = `${erroSaida}${dados.toString()}`.slice(-2048);
    });
    ffmpeg.on("error", (erro) => {
      if (!parado) aoFalhar?.(erro);
    });
    ffmpeg.on("close", (codigo) => {
      if (!parado && codigo !== 0 && codigo !== null)
        aoFalhar?.(new Error(erroSaida.trim() || `ffmpeg saiu com código ${codigo}`));
    });

    const parar = () => {
      parado = true;
      ffmpeg.kill();
    };

    pipeline(
      Readable.from(this.#partes(url, total, () => parado)),
      ffmpeg.stdin,
      (erro) => {
        if (erro && !parado) aoFalhar?.(erro);
      },
    );

    return { pcm: ffmpeg.stdout, parar };
  }

  /** O áudio em blocos de 1 MB: `Range` aberto o CDN recusa. */
  async *#partes(
    url: string,
    total: number,
    cancelado: () => boolean,
  ): AsyncGenerator<Uint8Array> {
    let inicio = 0;
    while (!cancelado() && (total === 0 || inicio < total)) {
      const fim =
        total > 0
          ? Math.min(inicio + BLOCO_DE_DOWNLOAD, total) - 1
          : inicio + BLOCO_DE_DOWNLOAD - 1;
      const resposta = await fetch(url, { headers: { range: `bytes=${inicio}-${fim}` } });
      if (!resposta.ok || !resposta.body)
        throw new Error(`o YouTube recusou o áudio (HTTP ${resposta.status})`);
      let recebidos = 0;
      for await (const parte of resposta.body) {
        recebidos += parte.length;
        yield parte;
      }
      if (!recebidos) return;
      inicio += recebidos;
    }
  }
}

