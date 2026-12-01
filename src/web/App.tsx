import { Suspense, useEffect } from "react";
import { auth } from "./auth";
import { adiantarOEndereco, Entrar, Shell } from "./pedacos";
import { lerRota, navegar, useCaminho } from "./rota";

adiantarOEndereco();

export function App() {
  const rota = lerRota(useCaminho());
  const sessao = auth.useSession();
  const logado = !!sessao.data;

  useEffect(() => {
    if (sessao.isPending) return;
    if (!logado && rota.tela !== "entrar") navegar("/entrar", { substituir: true });
    if (logado && rota.tela === "entrar") navegar("/", { substituir: true });
  }, [sessao.isPending, logado, rota.tela]);

  if (sessao.isPending) return null;
  if (!sessao.data) {
    return rota.tela === "entrar" ? (
      <Suspense fallback={null}>
        <Entrar />
      </Suspense>
    ) : null;
  }
  if (rota.tela === "entrar") return null;
  return (
    <Suspense fallback={null}>
      <Shell rota={rota} email={sessao.data.user.email} />
    </Suspense>
  );
}
