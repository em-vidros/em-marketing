import type { BotId } from "./tipos";

/**
 * Qual bot responde uma conversa. Numa conversa nova dá para trocar até a primeira mensagem
 * sair; a partir dela o bot fica, porque o servidor grava a conversa com ele e recusa outro.
 */
export interface EscolhaDoBot {
  ler: () => BotId;
  travada: () => boolean;
  /** Troca o bot. Depois da primeira mensagem não muda nada. */
  escolher: (bot: BotId) => void;
  travar: () => void;
  assinar: (avisar: () => void) => () => void;
}

export function criarEscolhaDoBot(inicial: BotId, { travada = false } = {}): EscolhaDoBot {
  let bot = inicial;
  let presa = travada;
  const ouvintes = new Set<() => void>();
  const avisar = () => ouvintes.forEach((o) => o());
  return {
    ler: () => bot,
    travada: () => presa,
    escolher(novo) {
      if (presa || novo === bot) return;
      bot = novo;
      avisar();
    },
    travar() {
      if (presa) return;
      presa = true;
      avisar();
    },
    assinar(o) {
      ouvintes.add(o);
      return () => ouvintes.delete(o);
    },
  };
}
