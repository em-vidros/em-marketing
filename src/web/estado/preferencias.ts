import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";

export type VistaBiblioteca = "grade" | "lista";
export type VisaoCalendario = "day" | "week" | "month";

const CHAVE = "em-marketing:preferencias";

const storageSeguro: StateStorage = {
  getItem(name) {
    try {
      return typeof localStorage === "undefined" ? null : localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem(name, value) {
    try {
      if (typeof localStorage !== "undefined") localStorage.setItem(name, value);
    } catch {}
  },
  removeItem(name) {
    try {
      if (typeof localStorage !== "undefined") localStorage.removeItem(name);
    } catch {}
  },
};

function lerLegados() {
  const vCal = storageSeguro.getItem("calendario:visao");
  return {
    barraOculta: storageSeguro.getItem("barra-oculta") === "1",
    vistaBiblioteca: (storageSeguro.getItem("biblioteca:vista") === "lista" ? "lista" : "grade") as VistaBiblioteca,
    visaoCalendario: (vCal === "day" || vCal === "week" || vCal === "month" ? vCal : "week") as VisaoCalendario,
    arquivadasAberta: storageSeguro.getItem("barra:arquivadas-aberta") === "1",
    equipeAberta: storageSeguro.getItem("barra:equipe-aberta") !== "0",
  };
}

export interface PreferenciasState {
  barraOculta: boolean;
  setBarraOculta: (barraOculta: boolean) => void;
  vistaBiblioteca: VistaBiblioteca;
  setVistaBiblioteca: (vistaBiblioteca: VistaBiblioteca) => void;
  visaoCalendario: VisaoCalendario;
  setVisaoCalendario: (visaoCalendario: VisaoCalendario) => void;
  arquivadasAberta: boolean;
  setArquivadasAberta: (arquivadasAberta: boolean) => void;
  alternarArquivadas: () => void;
  equipeAberta: boolean;
  alternarEquipe: () => void;
}

export const usePreferencias = create<PreferenciasState>()(
  persist(
    (set) => ({
      ...lerLegados(),
      setBarraOculta: (barraOculta) => set({ barraOculta }),
      setVistaBiblioteca: (vistaBiblioteca) => set({ vistaBiblioteca }),
      setVisaoCalendario: (visaoCalendario) => set({ visaoCalendario }),
      setArquivadasAberta: (arquivadasAberta) => set({ arquivadasAberta }),
      alternarArquivadas: () => set((s) => ({ arquivadasAberta: !s.arquivadasAberta })),
      equipeAberta: lerLegados().equipeAberta,
      alternarEquipe: () => set((s) => ({ equipeAberta: !s.equipeAberta })),
    }),
    {
      name: CHAVE,
      version: 1,
      storage: createJSONStorage(() => storageSeguro),
      partialize: (s) => ({
        barraOculta: s.barraOculta,
        vistaBiblioteca: s.vistaBiblioteca,
        visaoCalendario: s.visaoCalendario,
        arquivadasAberta: s.arquivadasAberta,
        equipeAberta: s.equipeAberta,
      }),
    },
  ),
);
