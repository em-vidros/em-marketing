import { useEffect } from "react";
import { create } from "zustand";
import { MAXIMO_MARCADAS } from "../../agent/limitesDoPedido";
import { apiReferencias, pegar as pegarApi, type Carga, type ReferenciaDaApi } from "../api";
import { mostrarAviso } from "../componentes/menu/Avisos";
import type { Aviso } from "../componentes/menu/conversas";
import { pilhaDeDesfazer, type PilhaDeDesfazer } from "./desfazer";

/** Os mesmos limites do POST /api/referencias, checados antes para o erro sair na hora. */
export const ACEITOS = ["image/png", "image/jpeg", "image/webp"];
export const MAXIMO_BYTES = 10 * 1024 * 1024;
const ESPERA = 15_000;

export interface EnviandoReferencia {
  id: number;
  url: string;
}

/** Marca ou desmarca; passando de MAXIMO_MARCADAS, a lista volta igual. */
export function alternada(marcadas: readonly ReferenciaDaApi[], r: ReferenciaDaApi): readonly ReferenciaDaApi[] {
  if (marcadas.some((x) => x.id === r.id)) return marcadas.filter((x) => x.id !== r.id);
  return marcadas.length < MAXIMO_MARCADAS ? [...marcadas, r] : marcadas;
}

/** A referência ativa que guarda este arquivo: a imagem do pedido que alguém já guardou. */
export const naBiblioteca = (c: Carga<ReferenciaDaApi[]>, arquivo: string) =>
  c.estado === "pronto" ? c.dados.find((r) => r.arquivo === arquivo) : undefined;

function filtrarCarga(bruta: Carga<ReferenciaDaApi[]>, removidas: ReadonlySet<string>): Carga<ReferenciaDaApi[]> {
  if (bruta.estado !== "pronto" || removidas.size === 0) return bruta;
  return { estado: "pronto", dados: bruta.dados.filter((r) => !removidas.has(r.id)) };
}

function recolocarReferencia(bruta: Carga<ReferenciaDaApi[]>, restaurada: ReferenciaDaApi): Carga<ReferenciaDaApi[]> {
  if (bruta.estado !== "pronto") return bruta;
  if (bruta.dados.some((x) => x.id === restaurada.id)) {
    return { estado: "pronto", dados: bruta.dados.map((x) => (x.id === restaurada.id ? restaurada : x)) };
  }
  return { estado: "pronto", dados: [restaurada, ...bruta.dados] };
}

export interface ApiReferencias {
  enviar(arquivo: File): Promise<ReferenciaDaApi>;
  remover(id: string): Promise<void>;
  restaurar(id: string): Promise<ReferenciaDaApi>;
}

export interface DepsReferencias {
  api: ApiReferencias;
  pegar: (caminho: string, sinal?: AbortSignal) => Promise<ReferenciaDaApi[]>;
  avisar: (a: Aviso) => void;
  pilha: PilhaDeDesfazer;
  buscar?: (url: string) => Promise<Response>;
}

export interface ReferenciasState {
  bruta: Carga<ReferenciaDaApi[]>;
  carga: Carga<ReferenciaDaApi[]>;
  removidas: ReadonlySet<string>;
  enviando: readonly EnviandoReferencia[];
  marcadas: readonly ReferenciaDaApi[];
  garantir: () => Promise<void>;
  carregar: () => Promise<void>;
  enviar: (arquivos: File[]) => void;
  remover: (r: ReferenciaDaApi) => Promise<void>;
  alternarMarcada: (r: ReferenciaDaApi) => void;
  limparMarcadas: () => void;
  usarComoReferencia: (url: string, nome: string) => Promise<boolean>;
}

export function criarReferenciasStore({ api, pegar, avisar, pilha, buscar = globalThis.fetch }: DepsReferencias) {
  let pedido: Promise<void> | null = null;
  let proximoEnvio = 0;
  /** Uma imagem da Biblioteca que ainda não é referência vira uma na primeira vez; as próximas só marcam. */
  const jaVirou = new Map<string, ReferenciaDaApi>();

  return create<ReferenciasState>((set, get) => ({
    bruta: { estado: "carregando" },
    carga: { estado: "carregando" },
    removidas: new Set<string>(),
    enviando: [],
    marcadas: [],

    garantir() {
      return pedido ?? get().carregar();
    },

    carregar() {
      if (get().bruta.estado === "erro") {
        set({ bruta: { estado: "carregando" }, carga: { estado: "carregando" } });
      }
      const p = pegar("/api/referencias", AbortSignal.timeout(ESPERA))
        .then((dados) => {
          const bruta: Carga<ReferenciaDaApi[]> = { estado: "pronto", dados };
          set((s) => ({ bruta, carga: filtrarCarga(bruta, s.removidas) }));
        })
        .catch((erro: Error) => {
          const demorou = erro.name === "TimeoutError" ? new Error("O servidor demorou mais de 15 segundos para responder.") : erro;
          set((s) => {
            if (s.bruta.estado === "pronto") return s;
            const bruta: Carga<ReferenciaDaApi[]> = { estado: "erro", erro: demorou };
            return { bruta, carga: bruta };
          });
        });
      pedido = p;
      return p;
    },

    enviar(arquivos) {
      for (const arquivo of arquivos) {
        if (!ACEITOS.includes(arquivo.type)) {
          avisar({ tipo: "erro", texto: `${arquivo.name || "A imagem"} não entrou: a referência precisa ser PNG, JPEG ou WebP.` });
          continue;
        }
        if (arquivo.size > MAXIMO_BYTES) {
          avisar({ tipo: "erro", texto: `${arquivo.name || "A imagem"} não entrou: passa de 10 MB.` });
          continue;
        }
        const item = { id: proximoEnvio++, url: URL.createObjectURL(arquivo) };
        set((s) => ({ enviando: [item, ...s.enviando] }));
        api
          .enviar(arquivo)
          .then(() => get().carregar())
          .catch((e: Error) => avisar({ tipo: "erro", texto: `Não deu para guardar a referência. ${e.message}` }))
          .finally(() => {
            set((s) => ({ enviando: s.enviando.filter((x) => x.id !== item.id) }));
            URL.revokeObjectURL(item.url);
          });
      }
    },

    async remover(r) {
      const estavaMarcada = get().marcadas.some((m) => m.id === r.id);
      const removidasDoCache: [string, ReferenciaDaApi][] = [];
      for (const [url, ref] of jaVirou) {
        if (ref.id === r.id) {
          removidasDoCache.push([url, ref]);
          jaVirou.delete(url);
        }
      }
      set((s) => {
        const removidas = new Set(s.removidas);
        removidas.add(r.id);
        return {
          removidas,
          carga: filtrarCarga(s.bruta, removidas),
          marcadas: estavaMarcada ? s.marcadas.filter((m) => m.id !== r.id) : s.marcadas,
        };
      });
      try {
        await api.remover(r.id);
      } catch (e) {
        for (const [url, ref] of removidasDoCache) jaVirou.set(url, ref);
        set((s) => {
          const removidas = new Set(s.removidas);
          removidas.delete(r.id);
          const marcadas =
            estavaMarcada && !s.marcadas.some((m) => m.id === r.id) && s.marcadas.length < MAXIMO_MARCADAS
              ? [...s.marcadas, r]
              : s.marcadas;
          return { removidas, carga: filtrarCarga(s.bruta, removidas), marcadas };
        });
        avisar({ tipo: "erro", texto: `Não deu para remover a referência. ${e instanceof Error ? e.message : String(e)}` });
        return;
      }
      const chave = pilha.empilhar(async () => {
        const restaurada = await api.restaurar(r.id);
        for (const [url] of removidasDoCache) jaVirou.set(url, restaurada);
        set((s) => {
          const removidas = new Set(s.removidas);
          removidas.delete(r.id);
          const bruta = recolocarReferencia(s.bruta, restaurada);
          const marcadas =
            estavaMarcada && !s.marcadas.some((m) => m.id === r.id) && s.marcadas.length < MAXIMO_MARCADAS
              ? [...s.marcadas, restaurada]
              : s.marcadas;
          return { removidas, bruta, carga: filtrarCarga(bruta, removidas), marcadas };
        });
        void get().carregar();
      });
      avisar({ tipo: "desfazivel", chave, texto: "Referência removida." });
    },

    alternarMarcada(r) {
      const atual = get().marcadas;
      const nova = alternada(atual, r);
      if (nova === atual) {
        avisar({ tipo: "erro", texto: `Só ${MAXIMO_MARCADAS} referências por pedido. Tire uma para trocar.` });
        return;
      }
      set({ marcadas: nova });
    },

    limparMarcadas() {
      if (!get().marcadas.length) return;
      set({ marcadas: [] });
    },

    async usarComoReferencia(url, nome) {
      const antes = jaVirou.get(url);
      if (antes) {
        get().alternarMarcada(antes);
        return true;
      }
      try {
        const resposta = await buscar(url);
        if (!resposta.ok) throw new Error("Não deu para abrir a imagem.");
        const blob = await resposta.blob();
        const arquivo = new File([blob], nome, { type: blob.type || "image/png" });
        const criada = await api.enviar(arquivo);
        jaVirou.set(url, criada);
        void get().carregar();
        get().alternarMarcada(criada);
        return true;
      } catch (e) {
        avisar({ tipo: "erro", texto: e instanceof Error ? e.message : "Não deu para usar como referência." });
        return false;
      }
    },
  }));
}

export const useReferenciasStore = criarReferenciasStore({
  api: apiReferencias,
  pegar: (caminho, sinal) => pegarApi<ReferenciaDaApi[]>(caminho, sinal),
  avisar: mostrarAviso,
  pilha: pilhaDeDesfazer,
});

export function useReferencias(): Carga<ReferenciaDaApi[]> {
  useEffect(() => void useReferenciasStore.getState().garantir(), []);
  return useReferenciasStore((s) => s.carga);
}
