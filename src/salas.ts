// Escolha da sala de voz para tocar.
//
// O protocolo de bots **não diz onde cada pessoa está**: o gateway entrega as
// mensagens e, da voz, só os eventos da sala em que o próprio bot está. Então a
// sala sai do que o comando pediu, da sala em que o bot já está, do
// `VERTICE_CANAL` ou do canal de texto de onde veio o comando — a convenção do
// Vértice é a sala de voz ter o mesmo código (ou nome) do canal de texto.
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

export const listarSalas = (salas: readonly SalaDeVoz[]): string =>
  salas.map((sala) => `${sala.code} (${sala.nome})`).join(", ") || "nenhuma";

/**
 * A sala onde tocar: o que o comando pediu, depois as preferidas (sala atual,
 * `VERTICE_CANAL`), depois o canal de texto de origem, e por fim a única sala
 * liberada. Sem nada disso, devolve um erro que ensina a pedir.
 */
export function escolherSala({
  salas,
  pedida,
  preferidas = [],
  origem,
}: PedidoDeSala): Escolha {
  const explicita = pedida?.trim();
  if (explicita) {
    const achada = acharSala(salas, explicita);
    if (achada) return { code: achada.code };
    return {
      erro: `não tenho a sala de voz "${explicita}" liberada (tenho: ${listarSalas(salas)})`,
    };
  }

  for (const candidata of preferidas) {
    if (!candidata) continue;
    const achada = acharSala(salas, candidata);
    if (achada) return { code: achada.code };
  }

  const daOrigem = acharSala(salas, origem);
  if (daOrigem) return { code: daOrigem.code };

  if (salas.length === 1 && salas[0]) return { code: salas[0].code };

  const exemplo = salas[0]?.code ?? "SALA";
  return {
    erro:
      `não sei em qual sala tocar: diga no comando (ex.: !play <link> ${exemplo}) ` +
      `— tenho: ${listarSalas(salas)}`,
  };
}
