// Escolha da sala de voz para tocar.
//
// O evento que traz o comando carrega `autorVoz`: a sala de voz em que quem
// escreveu estava naquele instante (retrato do evento, não presença ao vivo).
// É a melhor pista de "a sala da pessoa" e ganha da sala em que o bot já está,
// do `VERTICE_CANAL` e do canal de texto. Sem ela, a sala sai do que o comando
// pediu, da sala atual, do `VERTICE_CANAL` ou do canal de texto de onde veio o
// comando — a convenção do Vértice é a sala de voz ter o mesmo código (ou nome)
// do canal de texto.
export interface SalaDeVoz {
  code: string;
  nome: string;
}

export type Escolha = { code: string } | { erro: string };

export interface PedidoDeSala {
  /** As salas de voz que o painel liberou para o bot. */
  salas: readonly SalaDeVoz[];
  /** O que o comando pediu (`!play <link> musica`). */
  pedida?: string;
  /**
   * A sala de voz em que quem chamou estava (`mensagem.autorVoz`). Ganha das
   * preferidas porque é onde a pessoa está de fato; se ela não estiver liberada
   * para o bot, é ignorada e a escolha segue pelas próximas pistas.
   */
  autorVoz?: string | null;
  /** Candidatas em ordem, quando o comando não pediu nada (`atual`, `VERTICE_CANAL`). */
  preferidas?: readonly (string | null | undefined)[];
  /** Canal de texto de onde veio o comando. */
  origem: string;
}

const semAcento = (valor: string): string =>
  valor
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

/** O código que o painel usa para “todas as salas” (`canaisVoz: ["*"]`). */
export const CURINGA = "*";

/** O painel liberou **todas** as salas de voz? */
export const temCuringa = (salas: readonly SalaDeVoz[]): boolean =>
  salas.some((sala) => sala.code === CURINGA);

/** Código de sala do Vértice: até 8 caracteres, sem espaço e sem acento. */
export const pareceCodigoDeSala = (valor: string): boolean => /^[A-Za-z0-9_-]{1,8}$/.test(valor);

/** Sala por código (`musica`) ou pelo nome (`Música`), sem caixa nem acento. */
export function acharSala(
  salas: readonly SalaDeVoz[],
  procurada: string,
): SalaDeVoz | null {
  const alvo = semAcento(procurada);
  if (!alvo) return null;
  return (
    salas.find((sala) => semAcento(sala.code) === alvo) ??
    salas.find((sala) => semAcento(sala.nome) === alvo) ??
    null
  );
}

/**
 * A sala pedida, resolvida. Com o curinga, o `*` quer dizer “qualquer uma”: um
 * código que não está na lista **continua valendo**, porque a lista é a foto da
 * conexão e a sala pode ter nascido (ou sido liberada) depois — quem confere de
 * verdade é o servidor, na hora de entrar. Sem curinga, só o que está na lista.
 */
function resolver(
  salas: readonly SalaDeVoz[],
  procurada: string | null | undefined,
): SalaDeVoz | null {
  const alvo = (procurada ?? "").trim();
  if (!alvo) return null;
  const achada = acharSala(salas, alvo);
  if (achada) return achada;
  if (!temCuringa(salas) || !pareceCodigoDeSala(alvo)) return null;
  return { code: alvo.toUpperCase(), nome: alvo };
}

export const listarSalas = (salas: readonly SalaDeVoz[]): string => {
  const nomes = salas
    .filter((sala) => sala.code !== CURINGA)
    .map((sala) => `${sala.code} (${sala.nome})`);
  if (temCuringa(salas)) nomes.push("todas as salas");
  return nomes.join(", ") || "nenhuma";
};

/**
 * As salas que servem o pedido, em ordem de preferência e sem repetição: a de
 * quem chamou (`autorVoz`), as preferidas (sala atual, `VERTICE_CANAL`), a do
 * canal de texto de origem e, por último, a única liberada. Lista vazia = nada
 * decidiu (o `escolherSala` transforma isso no erro que ensina a pedir).
 */
export function salasCandidatas({
  salas,
  autorVoz,
  preferidas = [],
  origem,
}: Omit<PedidoDeSala, "pedida">): SalaDeVoz[] {
  const ordem: SalaDeVoz[] = [];
  const vistas = new Set<string>();
  const incluir = (sala: SalaDeVoz | null): void => {
    if (!sala || vistas.has(sala.code)) return;
    vistas.add(sala.code);
    ordem.push(sala);
  };
  incluir(resolver(salas, autorVoz));
  for (const candidata of preferidas) incluir(resolver(salas, candidata));
  incluir(resolver(salas, origem));
  // Com o curinga a lista já são “todas”, e o `*` não é sala: nunca entra.
  if (!temCuringa(salas) && salas.length === 1) incluir(salas[0] ?? null);
  return ordem;
}

/**
 * As salas a varrer quando nenhuma pista decidiu: a do canal de texto primeiro,
 * as outras depois. Com o curinga, a do canal entra mesmo sem estar na foto da
 * conexão (sala criada depois), e o `*` nunca entra — ele não é sala.
 */
export function salasParaProcurar({
  salas,
  origem,
}: {
  salas: readonly SalaDeVoz[];
  origem: string;
}): SalaDeVoz[] {
  const ordem: SalaDeVoz[] = [];
  const vistas = new Set<string>();
  const incluir = (sala: SalaDeVoz | null): void => {
    if (!sala || vistas.has(sala.code)) return;
    vistas.add(sala.code);
    ordem.push(sala);
  };
  incluir(resolver(salas, origem));
  for (const sala of salas) if (sala.code !== CURINGA) incluir(sala);
  return ordem;
}

/**
 * A sala onde tocar: o que o comando pediu, a sala de voz de quem chamou
 * (`autorVoz`), as preferidas (sala atual, `VERTICE_CANAL`), o canal de texto de
 * origem e, por fim, a única sala liberada. Sem nada disso, devolve um erro que
 * ensina a pedir.
 */
export function escolherSala(pedido: PedidoDeSala): Escolha {
  const explicita = pedido.pedida?.trim();
  if (explicita) {
    const achada = resolver(pedido.salas, explicita);
    if (achada) return { code: achada.code };
    return {
      erro: `não tenho a sala de voz "${explicita}" liberada (tenho: ${listarSalas(pedido.salas)})`,
    };
  }

  const primeira = salasCandidatas(pedido)[0];
  if (primeira) return { code: primeira.code };

  const exemplo = pedido.salas.find((sala) => sala.code !== CURINGA)?.code ?? "SALA";
  return {
    erro:
      `não sei em qual sala tocar: diga no comando (ex.: !play <link> ${exemplo}) ` +
      `— tenho: ${listarSalas(pedido.salas)}`,
  };
}
