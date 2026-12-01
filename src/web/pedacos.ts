import { lerRota, type Rota } from "./rota";
import { sobDemanda } from "./sobDemanda";

// Cada tela é um pedaço à parte, e o Shell também: quem abre a conversa não baixa o calendário, e quem ainda
// não entrou só baixa a tela de entrar.
export const Shell = sobDemanda(() => import("./Shell").then((m) => m.Shell));
export const Entrar = sobDemanda(() => import("./telas/Entrar").then((m) => m.Entrar));
export const TelaConversa = sobDemanda(() => import("./telas/Conversa").then((m) => m.TelaConversa));
export const Atividade = sobDemanda(() => import("./telas/Atividade").then((m) => m.Atividade));
export const Biblioteca = sobDemanda(() => import("./telas/Biblioteca").then((m) => m.Biblioteca));
export const Arte = sobDemanda(() => import("./telas/Arte").then((m) => m.Arte));
export const Calendario = sobDemanda(() => import("./telas/Calendario").then((m) => m.Calendario));
export const Uso = sobDemanda(() => import("./telas/Uso").then((m) => m.Uso));
export const Bot = sobDemanda(() => import("./telas/Bot").then((m) => m.default));
export const NovoBot = sobDemanda(() => import("./telas/NovoBot").then((m) => m.default));

export const TELAS: Record<Rota["tela"], { adiantar: () => void } | null> = {
  entrar: Entrar,
  nova: TelaConversa,
  conversa: TelaConversa,
  atividade: Atividade,
  biblioteca: Biblioteca,
  arte: Arte,
  calendario: Calendario,
  uso: Uso,
  bot: Bot,
  "novo-bot": NovoBot,
  "nao-encontrada": null,
};

/** Começa a baixar o que o endereço vai mostrar junto com a leitura da sessão, em vez de esperar a sessão voltar. */
export function adiantarOEndereco() {
  const { tela } = lerRota(location.pathname);
  if (tela !== "entrar") Shell.adiantar();
  TELAS[tela]?.adiantar();
}
