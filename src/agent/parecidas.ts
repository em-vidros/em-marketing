import { emOrdem } from "../db";
import { generate3Arts } from "../domain/art/pipeline";
import type { Arquivos } from "../v2/arquivos";
import { ancoraParaGerar } from "../v2/referencias";
import { exigir, gravarPost, headlineParaGerar, transicionar, type Arte, type EtapaPost, type Origem } from "./post";
import { artePublica } from "./produzir";

const nao = (motivo: string) => ({ ok: false as const, motivo });

/**
 * "Mais como esta": 3 variações novas do mesmo post que mantêm o núcleo do conceito da variação escolhida e mudam uma
 * coisa cada, todas sobre a referência dela. Vale antes e depois da escolha; as novas substituem as opções, e as de
 * antes ficam na Biblioteca. A saída tem a forma de mostrar_artes, para a conversa desenhar o cartão de escolha.
 */
export async function gerarParecidas(post: EtapaPost | null, variante: number, arquivos: Arquivos) {
  const permitido = exigir(post, "artes");
  if (!permitido.ok) return permitido;
  const atual = permitido.post;
  const headline = headlineParaGerar(atual);
  if (!headline) return nao("Sem headline para gerar.");

  const opcoes = opcoesDo(atual);
  const base = opcoes.find((a) => a.variant === variante);
  if (!base || "foto" in base) return nao(`Não existe a variação ${variante} neste post. As opções são ${opcoes.map((a) => a.variant).join(", ")}.`);
  if (!base.conceito) return nao(`A variação ${variante} é de antes dos conceitos e não tem uma ideia guardada para repetir. Gere artes novas do post.`);

  const ancora = base.ancora ? await ancoraParaGerar(arquivos, base.ancora) : null;
  if (base.ancora && !ancora) return nao(`A referência da variação ${variante} não está mais no armazenamento. Gere artes novas do post.`);

  const formato = atual.formato === "stories" ? "stories" : "feed";
  const artes = await generate3Arts({ postId: atual.postId, brief: atual.brief, formato, ...headline, referencias: ancora ? [ancora] : [], anexos: [], parecidaCom: base.conceito });
  const gerado = transicionar(atual, { tipo: "artes", artes });
  if (!gerado.ok) return gerado;
  await gravarPost(gerado.post);

  return { ok: true as const, postId: atual.postId, formato, escolhida: null, artes: await emOrdem(artes, artePublica), proximoPasso: "As 3 parecidas já estão na conversa com o botão de escolha. Diga em uma frase o que cada uma mudou e pergunte qual a pessoa quer. Não chame mostrar_artes." };
}

/** As variações que a pessoa vê agora: as geradas antes da escolha, ou as opções depois dela. */
function opcoesDo(post: Origem<"artes">): Arte[] {
  switch (post.etapa) {
    case "headline":
      return [];
    case "artes":
      return post.artes;
    case "escolhida":
    case "legenda":
      return post.opcoes;
  }
}
