import { useEffect } from "react";
import {
  BOT_IDS,
  BOTS,
  CORES,
  FORMAS,
  ehBotFixo,
  porSetor,
  useEquipeStore,
  visualCriado,
  type BotDaEquipe,
  type BotFixo,
  type BotId,
  type Equipe,
  type Forma,
  type Visual,
} from "./estado/equipe";

export {
  BOT_IDS,
  BOTS,
  CORES,
  FORMAS,
  ehBotFixo,
  porSetor,
  visualCriado,
  type BotDaEquipe,
  type BotFixo,
  type BotId,
  type Equipe,
  type Forma,
  type Visual,
};

/** Relê GET /api/bots. Quem cria, apaga ou grava a config de um bot chama isto para a barra e a paleta mudarem. */
export const recarregarBots = (): Promise<void> => useEquipeStore.getState().recarregar();

export function useEquipe(): Equipe {
  useEffect(() => void useEquipeStore.getState().garantir(), []);
  return useEquipeStore((s) => s.equipe);
}
