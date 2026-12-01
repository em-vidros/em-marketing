import { type ComponentType, lazy } from "react";

const CHAVE_DA_RECARGA = "recarregou-por-chunk";

const guardar = (acao: () => void) => {
  try {
    acao();
  } catch {}
};

/**
 * Depois de um deploy, uma aba aberta antes dele pede um chunk que não existe mais. Recarregar uma vez traz o
 * index.html novo; se falhar de novo, o erro vai para o LimiteDeErro.
 */
function recarregarUmaVez(erro: unknown): never {
  let jaRecarregou = true;
  guardar(() => (jaRecarregou = sessionStorage.getItem(CHAVE_DA_RECARGA) === "1"));
  if (!jaRecarregou) {
    guardar(() => sessionStorage.setItem(CHAVE_DA_RECARGA, "1"));
    location.reload();
  }
  throw erro;
}

/**
 * Um componente num pedaço à parte, baixado na primeira vez que aparece. `adiantar` começa o download antes,
 * sem esperar o render, e engole a falha: quem mostra o erro é o render.
 */
export function sobDemanda<P extends object>(importar: () => Promise<ComponentType<P>>) {
  const Componente = lazy(() =>
    importar().then((componente) => {
      guardar(() => sessionStorage.removeItem(CHAVE_DA_RECARGA));
      return { default: componente };
    }, recarregarUmaVez),
  );
  return Object.assign(Componente, { adiantar: () => void importar().catch(() => {}) });
}
