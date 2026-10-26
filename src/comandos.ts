// Ler um comando digitado: com `!`, com `/`, sem prefixo ou depois de um `@bot`.
// Funções puras — o `radio.ts` só chama, e o teste não precisa de servidor.
export interface ComandoLido {
  nome: string;
  /** Tudo o que veio depois do comando. */
  resto: string;
}

/** Tira o `@` do começo (usuário ou nome de exibição do bot). */
export const semMencao = (texto: string): string =>
  texto.trim().replace(/^(?:@\S+\s*)+/, "").trim();

/**
 * O primeiro token conhecido, com `!`/`/` ou sem. Os primeiros tokens são
 * varridos (e não só o primeiro) porque a menção pode ter sobrevivido ao
 * `semMencao` — `@Música do Pátio play x` deixa `do Pátio play x`.
 */
export function comandoEm(
  texto: string,
  conhecidos: readonly string[],
): ComandoLido | null {
  const partes = texto.trim().split(/\s+/);
  for (const [indice, parte] of partes.slice(0, 4).entries()) {
    const nome = parte.replace(/^[!/]/, "").toLowerCase();
    if (conhecidos.includes(nome)) {
      return { nome, resto: partes.slice(indice + 1).join(" ") };
    }
  }
  return null;
}

export interface PedidoDePlay {
  /** O link ou o termo de busca. */
  pedido: string;
  /** A sala pedida no fim do comando, quando houver. */
  sala?: string;
}

/**
 * `!play <link|termo> [sala]`: o último token é a sala só quando ele existe
 * entre as salas liberadas — assim `!play legião urbana` busca a frase inteira
 * em vez de tratar "urbana" como sala.
 *
 * `ehCodigo` cobre o bot com o curinga, em que a sala pode ter nascido depois da
 * conexão e não estar na lista: aí o código vale, mas **só quando o pedido é um
 * link** — é o que separa `!play https://… NOVA` de `!play legião urbana`.
 */
export function separarPlay(
  resto: string,
  ehSala: (token: string) => boolean,
  ehCodigo: (token: string) => boolean = () => false,
): PedidoDePlay {
  const partes = resto.trim().split(/\s+/).filter(Boolean);
  const ultima = partes.at(-1);
  if (partes.length > 1 && ultima) {
    const pedido = partes.slice(0, -1).join(" ");
    if (ehSala(ultima) || (/^https?:\/\//i.test(pedido) && ehCodigo(ultima)))
      return { pedido, sala: ultima };
  }
  return { pedido: partes.join(" ") };
}
