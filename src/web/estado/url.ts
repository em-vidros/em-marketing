import { parseAsString, parseAsStringLiteral, useQueryState, useQueryStates } from "nuqs";
import type { Pilar, StatusPost } from "../../db";
import { PILARES, STATUS_POST_VALORES } from "../componentes/peca";

export const PASTAS_BIBLIOTECA = ["todas", "selecionadas", "descartadas"] as const;
export type PastaBiblioteca = (typeof PASTAS_BIBLIOTECA)[number];

export const filtrosBiblioteca = {
  busca: parseAsString.withDefault(""),
  pasta: parseAsStringLiteral(PASTAS_BIBLIOTECA).withDefault("todas"),
  pilar: parseAsStringLiteral(PILARES),
  status: parseAsStringLiteral(STATUS_POST_VALORES),
};

export function useFiltrosBiblioteca() {
  const [filtros, setFiltros] = useQueryStates(filtrosBiblioteca, { clearOnDefault: true });
  return {
    ...filtros,
    setBusca: (busca: string) => void setFiltros({ busca }),
    setPasta: (pasta: PastaBiblioteca) => void setFiltros({ pasta }),
    setPilar: (pilar: Pilar | null) => void setFiltros({ pilar }),
    setStatus: (status: StatusPost | null) => void setFiltros({ status }),
    limpar: () => void setFiltros({ busca: "", pilar: null, status: null }),
  };
}

export const ABAS_ATIVIDADE = ["agora", "agendado", "historico"] as const;
export type AbaAtividade = (typeof ABAS_ATIVIDADE)[number];

export const abaAtividadeParser = parseAsStringLiteral(ABAS_ATIVIDADE).withDefault("agora").withOptions({ clearOnDefault: true });

export function useAbaAtividade() {
  return useQueryState("aba", abaAtividadeParser);
}
