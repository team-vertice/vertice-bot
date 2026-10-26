// Rádio do Vértice: toca o áudio de links do YouTube numa sala de voz.
//
//   npm start
//
// Comandos (em qualquer canal de texto em que o bot possa escutar):
//   !play <link|termo> [sala]  entra na voz e toca o vídeo, a playlist — ou o
//                              primeiro resultado da busca pelo nome
//   !pause               pausa o que está tocando
//   !resume              volta a tocar de onde parou
//   !playlist            mostra o que está tocando e o que vem depois
//   !entrar [sala]       entra na sala de voz sem tocar nada
//   !sair                sai da voz e limpa a fila
//
// A sala de voz segue esta ordem: a que o comando pediu (`!play <link> sala`);
// a sala de voz em que **quem chamou** está (`mensagem.autorVoz`, um retrato do
// evento); a sala em que o bot já está; `VERTICE_CANAL`; e a sala de mesmo
// código/nome do canal de texto (`!play` em `#musica` → `MUSICA`). Se nada
// decidir, ele entra nas liberadas até achar uma **com gente**.
//
// O `@bot` funciona em qualquer canal, inclusive nos que têm prefixo
// (`@maiconbot play <link>`). O prefixo do comando é o do canal, configurado no
// painel: com `/` lá, vira `/play`.
//
// Variáveis no `.env` (modelo: `.env.example`); `VERTICE_CANAL` é opcional e
// serve de sala padrão.
import "./ambiente.ts";
import { Bot, Voz, criarTransporteWrtc, type EntradaNaVoz } from "@openvertice/bot-sdk";
import { comandoEm, semMencao, separarPlay } from "./comandos.ts";
import {
  acharSala,
  escolherSala,
  listarSalas,
  pareceCodigoDeSala,
  salasCandidatas,
  salasParaProcurar,
  temCuringa,
  type SalaDeVoz,
} from "./salas.ts";
import { Tocador } from "./tocador.ts";
import { YouTube } from "./youtube.ts";

const token = process.env.VERTICE_BOT_TOKEN;
if (!token) {
  console.error(
    "Falta VERTICE_BOT_TOKEN: defina no `.env` (raiz do pacote) ou no comando, " +
      "ex.: VERTICE_BOT_TOKEN=vtb_… npm run radio — o `vtb_…` vem do painel, aba Bots.",
  );
  process.exit(1);
}

/** Sala padrão, quando o comando não pede uma e o canal de texto não casa. */
const CANAL_FIXO = process.env.VERTICE_CANAL?.trim() || null;

const mensagemDe = (erro: unknown): string =>
  erro instanceof Error ? erro.message : String(erro);

const duracaoDe = (duracao: number | null): string => {
  if (!duracao) return "ao vivo";
  const minutos = Math.floor(duracao / 60);
  const segundos = Math.floor(duracao % 60);
  return `${minutos}:${String(segundos).padStart(2, "0")}`;
};

const bot = new Bot({
  token,
  baseUrl: process.env.VERTICE_URL ?? "http://localhost:8080",
  intents: ["MESSAGES"],
  log: (linha) => console.log(`[${new Date().toISOString()}] ${linha}`),
});

// `@roamhq/wrtc` é carregado só aqui: sem voz, o bot nunca precisa dele.
const transporte = await criarTransporteWrtc();
// A track publicada sai **desta** fonte, e é ela que o tocador alimenta. Sem
// passar `track`, a `Voz` cria outra fonte e o bot transmitiria silêncio.
const fonte = transporte.criarFonteDeAudio();
const voz = new Voz(bot, {
  transporte,
  track: fonte.createTrack(),
  log: (linha) => console.log(`[voz] ${linha}`),
});

const youtube = new YouTube({ log: (linha) => console.log(`[youtube] ${linha}`) });

type Responder = (texto: string) => Promise<unknown>;

interface Contexto {
  /** Responde no canal de texto de onde veio o comando. */
  responder: Responder;
  /** Código do canal de texto de origem. */
  canal: string;
  /** Sala de voz em que quem chamou estava (`mensagem.autorVoz`), se estava em alguma. */
  autorVoz: string | null;
  /** Tudo o que veio depois do nome do comando. */
  resto: string;
}

interface Acao {
  descricao: string;
  executar: (contexto: Contexto) => Promise<void>;
}

/** Avisos do player chegam depois do comando: vão para o último canal usado. */
let canalDeAviso: string | null = null;
const avisar = (texto: string): void => {
  const canal = canalDeAviso ?? bot.canais?.texto[0]?.code;
  if (!canal) return;
  void bot.enviar(canal, texto).catch(() => undefined);
};

const tocador = new Tocador({
  fonte,
  youtube,
  log: (linha) => console.log(`[player] ${linha}`),
  aoFalhar: (faixa, erro) =>
    avisar(`não consegui tocar "${faixa.titulo}": ${erro.message}`),
  aoEsvaziar: () => avisar("a fila acabou"),
});

/** As salas de voz que o painel liberou para o bot. */
const salasDeVoz = (): SalaDeVoz[] => bot.canais?.voz ?? [];
/** Prefixo de comando do canal (`!`, `/`, ou nenhum). */
const prefixoDe = (code: string): string | null =>
  bot.canais?.texto.find((canal) => canal.code === code)?.prefixo ?? null;

/**
 * Espera o `voice.left` antes de trocar de sala: `voz.sair()` só pede a saída,
 * e entrar antes da confirmação deixaria as conexões da sala velha de pé.
 */
const esperarSaida = (): Promise<void> =>
  new Promise((pronto) => {
    if (!voz.canal) {
      pronto();
      return;
    }
    const fim = () => {
      clearTimeout(prazo);
      bot.off("voice.left", fim);
      pronto();
    };
    const prazo = setTimeout(fim, 2000);
    bot.on("voice.left", fim);
  });

async function entrarNaSala(code: string): Promise<EntradaNaVoz | null> {
  if (voz.canal === code) return null;
  if (voz.canal) {
    tocador.parar();
    voz.sair();
    await esperarSaida();
  }
  return await voz.entrar(code);
}

/**
 * Salas que o servidor recusou por acesso nesta sessão. O painel lista a sala,
 * mas quem decide é o servidor — e uma sala privada (ou uma liberação que mudou
 * depois do `identify`) só volta a funcionar quando o bot reconecta e recebe a
 * descoberta nova. Guardar a recusa evita repetir o erro a cada comando.
 */
const semAcesso = new Set<string>();

/** `true` quando o erro é de permissão (e não queda de rede ou timeout). */
const ehRecusaDeAcesso = (motivo: string): boolean =>
  /acesso|permiss|autoriz|proibid/i.test(motivo);

const marcarSemAcesso = (code: string, erro: unknown): void => {
  if (!ehRecusaDeAcesso(mensagemDe(erro))) return;
  semAcesso.add(code);
  console.warn(`[voz] ${code} recusada pelo servidor: não vou tentar de novo até reconectar`);
};

/** A descoberta nova (reconexão) pode ter mudado as salas: limpa as recusas. */
bot.on("ready", () => semAcesso.clear());

/**
 * Sem sala definida, entra nas liberadas até achar uma **com gente** — o último
 * recurso quando nem o `autorVoz` (a sala de quem chamou) decidiu: o gateway só
 * entrega os pares da sala em que o próprio bot acabou de entrar.
 */
async function procurarSalaComGente(origem: string): Promise<string | null> {
  const ordem = salasParaProcurar({ salas: salasDeVoz(), origem });
  if (!ordem.length) return null;
  /** Última sala em que o bot realmente entrou (vazia, mas acessível). */
  let entrouEm: string | null = null;
  for (const sala of ordem) {
    if (semAcesso.has(sala.code)) continue;
    try {
      const entrada = await entrarNaSala(sala.code);
      entrouEm = sala.code;
      if (entrada?.peers.some((peer) => !peer.bot)) return sala.code;
    } catch (erro) {
      console.warn(`[voz] não entrei em ${sala.code}: ${mensagemDe(erro)}`);
      marcarSemAcesso(sala.code, erro);
    }
  }
  // Ninguém em nenhuma: fica na sala que casa com o canal (ou na primeira) e
  // espera alguém entrar. Se nem ela deixar, fica na última que aceitou.
  const destino = ordem[0]?.code ?? null;
  if (destino && destino !== entrouEm && !semAcesso.has(destino)) {
    try {
      await entrarNaSala(destino);
      return destino;
    } catch (erro) {
      /* as tentativas acima já avisaram */
      marcarSemAcesso(destino, erro);
    }
  }
  return entrouEm ?? destino;
}

/** Salas a tentar, em ordem de preferência. */
type Destino = { candidatas: string[] } | { erro: string };

/**
 * A sala onde tocar, em ordem de tentativa: o pedido explícito; a sala de voz de
 * quem chamou; a sala atual; `VERTICE_CANAL`; a de mesmo nome do canal de texto;
 * a única liberada. Sem nenhuma, procura gente. A lista inteira volta para o
 * chamador poder cair para a próxima quando o servidor recusar uma delas.
 */
async function resolverDestino(
  pedida: string | undefined,
  origem: string,
  autorVoz: string | null = null,
): Promise<Destino> {
  const pedido = {
    salas: salasDeVoz(),
    pedida,
    autorVoz,
    preferidas: [voz.canal, CANAL_FIXO],
    origem,
  };
  const escolha = escolherSala(pedido);
  if (pedida?.trim()) {
    // Sala pedida é ordem, não sugestão: não troca por outra sozinho.
    return "erro" in escolha ? escolha : { candidatas: [escolha.code] };
  }
  const todas = salasCandidatas(pedido).map((sala) => sala.code);
  const candidatas = todas.filter((code) => !semAcesso.has(code));
  if (candidatas.length) return { candidatas };
  if (todas.length) {
    // Todas as pistas desta sessão já foram recusadas pelo servidor: insistir
    // só repetiria o mesmo erro até o bot reconectar (novo `identify`).
    return {
      erro:
        `não consigo entrar em ${todas.join(", ")}: o servidor recusou o acesso — ` +
        "libere a sala em \"canais de voz\" no painel e reinicie o bot",
    };
  }
  const procurada = await procurarSalaComGente(origem);
  if (procurada) return { candidatas: [procurada] };
  return "erro" in escolha ? escolha : { candidatas: [escolha.code] };
}

/**
 * Entra na primeira sala que o servidor aceitar.
 *
 * O painel pode liberar uma sala que o servidor recusa na entrada (`O bot não
 * tem acesso a esta sala`) — sala privada, ou liberação mudada depois do
 * `identify`. Numa escolha automática (a sala de quem chamou, por exemplo) o bot
 * cai para a próxima pista em vez de perder o comando; numa sala pedida no
 * comando a lista tem um item só, então ele não troca de sala por conta própria.
 */
async function entrarNoDestino(destino: {
  candidatas: string[];
}): Promise<
  | { code: string; recusadas: { code: string; motivo: string }[] }
  | { erro: string }
> {
  const recusadas: { code: string; motivo: string }[] = [];
  for (const code of destino.candidatas) {
    try {
      await entrarNaSala(code);
      return { code, recusadas };
    } catch (erro) {
      const motivo = mensagemDe(erro);
      recusadas.push({ code, motivo });
      marcarSemAcesso(code, erro);
      console.warn(`[voz] não entrei em ${code}: ${motivo}`);
    }
  }
  if (recusadas.length === 1) {
    const [unica] = recusadas as [{ code: string; motivo: string }];
    return { erro: `não consegui entrar em ${unica.code}: ${unica.motivo}` };
  }
  const detalhe = recusadas.map(({ code, motivo }) => `${code}: ${motivo}`).join(" | ");
  return {
    erro: `não consegui entrar em nenhuma sala (${detalhe}) — confira as salas de voz liberadas no painel`,
  };
}

/** Aviso curto quando alguma sala automática foi recusada no caminho. */
const avisoDeRecusa = (recusadas: { code: string }[]): string =>
  recusadas.length ? ` (${recusadas.map(({ code }) => code).join(", ")} não aceitou o bot)` : "";

const acoes: Record<string, Acao> = {
  play: {
    descricao: "toca um link, uma playlist ou busca pelo nome [sala]",
    async executar({ responder, canal, autorVoz, resto }) {
      const { pedido, sala } = separarPlay(
        resto,
        (token) => Boolean(acharSala(salasDeVoz(), token)),
        // Com o curinga, sala criada depois da conexão ainda vale no comando.
        (token) => temCuringa(salasDeVoz()) && pareceCodigoDeSala(token),
      );
      if (!pedido) {
        await responder(
          "manda um link ou o nome: !play https://youtu.be/… [sala] | !play legião urbana",
        );
        return;
      }
      // Resolve o pedido antes de arrastar o bot para outra sala.
      let resolvido;
      try {
        resolvido = await youtube.resolver(pedido);
      } catch (erro) {
        await responder(
          /^https?:/i.test(pedido)
            ? `não consegui abrir esse link: ${mensagemDe(erro)}`
            : `não achei nada para "${pedido}": ${mensagemDe(erro)}`,
        );
        return;
      }
      const destino = await resolverDestino(sala, canal, autorVoz);
      if ("erro" in destino) {
        await responder(destino.erro);
        return;
      }
      const entrada = await entrarNoDestino(destino);
      if ("erro" in entrada) {
        await responder(entrada.erro);
        return;
      }
      // A sala onde o bot realmente entrou, com o aviso de uma recusa no caminho.
      const onde = `${entrada.code}${avisoDeRecusa(entrada.recusadas)}`;
      tocador.enfileirar(resolvido.faixas);
      const escolhida = resolvido.faixas[0];
      if (resolvido.tipo === "busca" && escolhida) {
        await responder(
          `busquei "${resolvido.titulo}" e achei: ${escolhida.titulo}` +
            `${escolhida.autor ? ` — ${escolhida.autor}` : ""}` +
            ` (${duracaoDe(escolhida.duracao)}) em ${onde}`,
        );
        return;
      }
      if (resolvido.tipo === "playlist") {
        await responder(
          `playlist "${resolvido.titulo}": ${resolvido.faixas.length} faixa(s) na fila em ${onde}`,
        );
        return;
      }
      const faixa = resolvido.faixas[0];
      if (!faixa) {
        await responder("essa faixa não está disponível");
        return;
      }
      const tocando =
        tocador.atual?.id === faixa.id && tocador.estado !== "parado";
      await responder(
        `${tocando ? "tocando" : "na fila"}: ${faixa.titulo}` +
          `${faixa.autor ? ` — ${faixa.autor}` : ""} (${duracaoDe(faixa.duracao)})` +
          ` em ${onde}`,
      );
    },
  },

  pause: {
    descricao: "pausa o que está tocando",
    async executar({ responder }) {
      if (!tocador.pausar()) {
        await responder("não tem nada tocando para pausar");
        return;
      }
      await responder(`pausado: ${tocador.atual?.titulo ?? ""}`);
    },
  },

  resume: {
    descricao: "volta a tocar de onde parou",
    async executar({ responder }) {
      if (!tocador.retomar()) {
        await responder("nada estava pausado");
        return;
      }
      await responder(`voltando: ${tocador.atual?.titulo ?? ""}`);
    },
  },

  playlist: {
    descricao: "mostra a fila",
    async executar({ responder }) {
      const atual = tocador.atual;
      const proximas = tocador.proximas;
      if (!atual && !proximas.length) {
        await responder("nada na fila: use !play <link>");
        return;
      }
      const linhas: string[] = [];
      if (voz.canal) linhas.push(`sala: ${voz.canal}`);
      if (atual) {
        const marca = tocador.estado === "pausado" ? "pausado" : "tocando";
        linhas.push(
          `${marca}: ${atual.titulo} — ${atual.autor} (${duracaoDe(atual.duracao)})`,
        );
      }
      const mostradas = proximas.slice(0, 15);
      mostradas.forEach((faixa, indice) => {
        linhas.push(
          `${indice + 1}. ${faixa.titulo} — ${faixa.autor} (${duracaoDe(faixa.duracao)})`,
        );
      });
      if (proximas.length > mostradas.length)
        linhas.push(`… e mais ${proximas.length - mostradas.length} na fila`);
      await responder(linhas.join("\n"));
    },
  },

  entrar: {
    descricao: "entra na sala de voz [sala]; sem argumento, na de quem chamou",
    async executar({ responder, canal, autorVoz, resto }) {
      const sala = resto.split(/\s+/).filter(Boolean)[0];
      const destino = await resolverDestino(sala, canal, autorVoz);
      if ("erro" in destino) {
        await responder(destino.erro);
        return;
      }
      if (voz.canal && destino.candidatas[0] === voz.canal) {
        await responder(`já estou em ${voz.canal}`);
        return;
      }
      const entrada = await entrarNoDestino(destino);
      if ("erro" in entrada) {
        await responder(entrada.erro);
        return;
      }
      await responder(
        `na sala ${entrada.code}${avisoDeRecusa(entrada.recusadas)} — !play <link> para tocar`,
      );
    },
  },

  sair: {
    descricao: "sai da sala de voz e limpa a fila",
    async executar({ responder }) {
      const estava = voz.canal;
      tocador.parar();
      voz.sair();
      await responder(estava ? "saí da voz" : "eu não estava na voz");
    },
  },
};

// Cada ação vira um comando anunciado ao servidor (o autocompletar do cliente
// usa o prefixo do canal — com `/` no painel, o mesmo nome vira `/play`).
for (const [nome, acao] of Object.entries(acoes)) {
  bot.command(nome, { descricao: acao.descricao }, async (contexto) => {
    canalDeAviso = contexto.canal.code;
    await acao.executar({
      responder: contexto.responder,
      canal: contexto.canal.code,
      // O evento diz em que sala de voz o autor estava ao mandar o comando.
      autorVoz: contexto.mensagem.autorVoz?.code ?? null,
      resto: contexto.resto,
    });
  });
}

/** Ids já atendidos, para `mention` + `message.created` não rodarem duas vezes. */
const jaTratadas = new Set<string>();
const NOMES = Object.keys(acoes);

/** Roda um comando que chegou fora do caminho normal (`/` sem prefixo, `@bot`). */
function despachar(
  texto: string,
  canal: string,
  id: string | null,
  autorVoz: string | null,
): void {
  if (id && jaTratadas.has(id)) return;
  const achado = comandoEm(texto, NOMES);
  if (!achado) return;
  if (id) {
    jaTratadas.add(id);
    if (jaTratadas.size > 50) {
      const maisAntiga = jaTratadas.values().next().value;
      if (maisAntiga) jaTratadas.delete(maisAntiga);
    }
  }
  canalDeAviso = canal;
  void acoes[achado.nome]!
    .executar({
      responder: (resposta) => bot.enviar(canal, resposta),
      canal,
      autorVoz,
      resto: achado.resto,
    })
    .catch((erro) => console.error(`[${achado.nome}] ${mensagemDe(erro)}`));
}

bot.on("message.created", (mensagem) => {
  if (mensagem.autorBot) return;
  console.log(`${mensagem.autor}: ${mensagem.texto ?? "(sem texto)"}`);
  const texto = mensagem.texto?.trim() ?? "";
  const canal = mensagem.sala;
  if (!canal || !texto.startsWith("/")) return;
  // Canal com prefixo `/`: o `bot.command` já tratou. Aqui é o canal **sem**
  // prefixo, onde o SDK vê o token `/play` e não casa com o comando `play`.
  if (prefixoDe(canal) === "/") return;
  despachar(texto, canal, mensagem.id, mensagem.autorVoz?.code ?? null);
});

// `mention` atravessa o prefixo do canal: é o que faz o comando valer em
// qualquer sala, inclusive nas que só deixam passar o que começa com `!`.
bot.on("mention", (mensagem) => {
  if (mensagem.autorBot) return;
  const canal = mensagem.sala;
  const texto = mensagem.texto?.trim() ?? "";
  if (!canal || !texto) return;
  const prefixo = prefixoDe(canal);
  // Mensagem que já passou pelo prefixo foi tratada pelo `bot.command`.
  if (prefixo && texto.startsWith(prefixo)) return;
  despachar(semMencao(texto), canal, mensagem.id, mensagem.autorVoz?.code ?? null);
});

bot.on("voice.peer.joined", ({ nome }) => console.log(`entrou ${nome}`));
bot.on("voice.left", () => tocador.parar());

try {
  await bot.start();
} catch (erro) {
  // Token errado, servidor fora do ar: sem gateway não há bot nem voz.
  console.error(`não consegui conectar: ${mensagemDe(erro)}`);
  transporte.fechar();
  process.exit(1);
}
console.log(
  `conectado como @${bot.bot?.usuario}; use !play <link ou nome> em qualquer canal ` +
    `(ou @${bot.bot?.usuario} play <nome>)`,
);
// O painel lista as salas de voz do bot, mas quem autoriza a entrada é o
// servidor: se ele recusar uma delas, o erro aparece no `[voz]` e o bot cai para
// a próxima pista. Este log ajuda a separar "não liberou no painel" de "o
// servidor recusou".
console.log(`salas de voz liberadas: ${listarSalas(salasDeVoz())}`);

const encerrar = async () => {
  tocador.parar();
  voz.sair();
  // Deixa o `voz.sair` sair no socket: sem isso o servidor só libera a vaga
  // quando percebe a conexão caída (o par sai com outro motivo).
  await new Promise((resolver) => setTimeout(resolver, 100));
  await bot.stop();
  transporte.fechar();
  process.exit(0);
};
for (const sinal of ["SIGINT", "SIGTERM"] as const)
  process.on(sinal, () => void encerrar());

