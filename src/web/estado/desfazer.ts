import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";

export interface Desfazivel {
  chave: number;
  desfazer: () => void | Promise<void>;
}

/**
 * A pilha de desfazer do app inteiro: conversas, config de bot, o que vier. O ⌘Z e o botão
 * do toast consomem a mesma entrada, então nada é desfeito duas vezes.
 */
export function criarPilhaDeDesfazer(limite = 20) {
  let proximaChave = 1;
  const store = createStore<{ pilha: readonly Desfazivel[] }>(() => ({ pilha: [] }));

  async function consumir(chave: number): Promise<void> {
    const entrada = store.getState().pilha.find((d) => d.chave === chave);
    if (!entrada) return;
    store.setState((s) => ({ pilha: s.pilha.filter((d) => d.chave !== chave) }));
    await entrada.desfazer();
  }

  return {
    empilhar(desfazer: Desfazivel["desfazer"]): number {
      const chave = proximaChave++;
      store.setState((s) => {
        const proxima = [...s.pilha, { chave, desfazer }];
        return { pilha: proxima.length > limite ? proxima.slice(proxima.length - limite) : proxima };
      });
      return chave;
    },
    contem: (chave: number) => store.getState().pilha.some((d) => d.chave === chave),
    /** Tira sem rodar: a ação falhou, ou o desfazer não faz mais sentido. */
    descartar(chave: number) {
      if (!store.getState().pilha.some((d) => d.chave === chave)) return;
      store.setState((s) => ({ pilha: s.pilha.filter((d) => d.chave !== chave) }));
    },
    consumir,
    /** O ⌘Z: desfaz a entrada mais nova e devolve a chave dela, ou null com a pilha vazia. */
    desfazerUltimo(): number | null {
      const ultima = store.getState().pilha.at(-1);
      if (!ultima) return null;
      void consumir(ultima.chave);
      return ultima.chave;
    },
    vazia: () => store.getState().pilha.length === 0,
    assinar: (ouvinte: () => void) => store.subscribe(ouvinte),
    store,
  };
}

export type PilhaDeDesfazer = ReturnType<typeof criarPilhaDeDesfazer>;

export const pilhaDeDesfazer = criarPilhaDeDesfazer();

export const useTemDesfazer = () => useStore(pilhaDeDesfazer.store, (s) => s.pilha.length > 0);
