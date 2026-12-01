import { type ComponentProps, Suspense } from "react";
import { sobDemanda } from "../sobDemanda";

// O Streamdown e o parser de Markdown pesam mais que a tela de conversa inteira, e "/" só precisa deles na primeira
// resposta. O download começa quando este módulo carrega, sem segurar a tela.
const MarkdownRico = sobDemanda(() => import("./MarkdownRico").then((m) => m.MarkdownRico));
MarkdownRico.adiantar();

/** Texto de um bot em Markdown. Enquanto o parser baixa, o texto aparece cru, no mesmo lugar. */
export function Markdown(props: ComponentProps<typeof MarkdownRico>) {
  return (
    <Suspense fallback={<p className={`whitespace-pre-wrap [overflow-wrap:anywhere] ${props.className ?? ""}`}>{props.texto}</p>}>
      <MarkdownRico {...props} />
    </Suspense>
  );
}
