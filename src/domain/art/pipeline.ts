import { gravarArquivo } from "../../armazem";
import { openai } from "../../openai";
import { CONCEITO_ANTIGO, dirigirArte, rotulosDoPedido, type Conceito, type DirecaoDoPost, type TresConceitos } from "./conceito";
import { gerarConferida } from "./conferencia";
import { generateArt, lerTextoDaArte, type Formato } from "./generate";
import { aplicarLogo } from "./logo";
import { palavrasDaArte, promptDaStory, promptDoPost, textosDaArte, textosDaStory, type Paleta } from "./prompt";
import { validarArte } from "./validate";
import type { Problema } from "../brand/validate";
import type { Publico } from "../publico";

export const PILARES = ["PROVA", "AUTORIDADE", "GENTE", "MARCA"] as const;
export type Pilar = (typeof PILARES)[number];

export interface Brief {
  /** §12.1 — todo post pertence a exatamente um pilar. */
  pilar: Pilar;
  /** §1.2 — para quem o post fala. A chamada da headline e da legenda segue o público. Brief antigo não tem. */
  publico?: Publico;
  tema: string;
  angulo?: string;
  data?: string;
  /**
   * §8.2 — a peça representa produto, obra, fábrica, maquinário ou pessoas da
   * EM Vidros? Se sim, ela exige foto real e não pode ser gerada.
   */
  precisaFotoReal?: boolean;
  /** GLOSSARY, Aviso e Data comemorativa: a ocasião que muda o molde, a paleta e o logo. Ausente num post comum e nos briefs antigos. */
  ocasiao?: Ocasiao;
}

export const OCASIOES = ["aviso", "data-comemorativa"] as const;
export type Ocasiao = (typeof OCASIOES)[number];

export const PAPEIS_DO_BLOCO = ["chamada", "data", "corpo", "lista", "destaque", "nota"] as const;

/** Um bloco do texto da arte além da headline e do apoio, como a data ou a lista de unidades de um aviso. */
export type Bloco = { papel: (typeof PAPEIS_DO_BLOCO)[number]; texto: string };

/** GLOSSARY, Texto da arte: as palavras que o modelo pinta, iguais nas três variações. */
export interface TextoDaArte {
  headline: string;
  apoio?: string;
  blocos: readonly Bloco[];
}

/**
 * A imagem que guiou uma variação: uma referência da Biblioteca, com a leitura da equipe, uma imagem que a pessoa colou
 * no pedido, que ninguém leu, ou o molde do aviso, que fica com o código. `arquivo` é a chave em /api/arquivos;
 * `caminho` é o arquivo do molde no repositório, em brand/referencias-posts/aviso.
 */
export type Ancora =
  | { origem: "biblioteca"; id: string; arquivo: string; leitura: string }
  | { origem: "pedido"; arquivo: string }
  | { origem: "molde"; caminho: string; leitura: string };

/** Uma âncora pronta para o modelo de imagem, com a própria imagem em JPEG. */
export type ReferenciaParaGerar = Ancora & { imagem: Uint8Array };

export interface ArtVariant {
  variant: number;
  /**
   * A imagem que guiou a variação. Null: a variação saiu no visual da casa.
   * Ausente nas artes gravadas antes das referências no chat, que não guardavam a imagem.
   */
  ancora?: Ancora | null;
  /** Só nas artes gravadas antes das referências no chat: o id da referência que guiou, sem a imagem. */
  referencia?: string;
  /** A ideia visual da variação, com os rótulos que passaram no filtro. Ausente nas artes de antes do diretor de arte. */
  conceito?: Conceito;
  path: string;
  /** Gate visual (§4, §6) — medido no JPEG final, ver art/validate.ts. */
  problemas: Problema[];
  /** As versões de antes dos ajustes, a mais recente por último. Voltar tira a última daqui. */
  anteriores?: VersaoAnterior[];
}

/** Uma versão da arte antes de um ajuste, com a story que valia para ela. */
export interface VersaoAnterior {
  path: string;
  problemas: Problema[];
  storyPath: string | null;
}

/** Os modelos que o pipeline chama. Os testes trocam os três juntos, para nenhum teste chegar à OpenAI. */
export interface IaDaArte {
  dirigir: (direcao: DirecaoDoPost) => Promise<TresConceitos>;
  gerar: typeof generateArt;
  lerTexto: (imagem: Uint8Array) => Promise<string[]>;
}

const IA_DA_OPENAI: IaDaArte = { dirigir: async (direcao) => dirigirArte(direcao, await openai()), gerar: generateArt, lerTexto: lerTextoDaArte };

/** O pedido de artes de um post: o que o diretor de arte e cada variação recebem. */
export interface PedidoDeArtes extends TextoDaArte {
  brief: Brief;
  formato: Formato;
  /** As palavras da pessoa, quando o post nasceu de um pedido. São fonte dos rótulos, como o brief. */
  pedido?: string;
  /** Estilo pedido pelo usuário. As 3 variações seguem a direção, cada uma sobre a base da sua referência. */
  direcao?: string;
  /** As âncoras, uma por variação, em rodízio quando vêm menos de 3. */
  referencias: readonly ReferenciaParaGerar[];
  /** Imagens extras do pedido (links colados, escolhas além da terceira). Vão nas 3 variações, depois da âncora. */
  anexos: readonly Uint8Array[];
  /** "Mais como esta": o conceito escolhido, cujo núcleo as 3 variações mantêm, mudando uma coisa cada. */
  parecidaCom?: Conceito;
}

/**
 * US-3: o diretor de arte escreve 3 conceitos e cada variação pinta o seu, ancorada numa imagem diferente, da Biblioteca
 * ou do pedido: a variação i usa o conceito i e a âncora i. Sem âncora, a variação sai no visual padrão da casa.
 * `ia` só muda nos testes.
 */
export async function generate3Arts(
  opts: PedidoDeArtes & {
    postId: number;
    /** Chamada a cada variação pronta, na ordem em que terminam, para a conversa mostrar a arte sem esperar as 3. */
    aoFicarPronta?: (arte: ArtVariant) => void;
  },
  ia: IaDaArte = IA_DA_OPENAI,
): Promise<ArtVariant[]> {
  if (opts.brief.precisaFotoReal)
    throw new Error(
      "§8.2: este post representa produto, obra, fábrica ou pessoas da EM Vidros e exige foto real. Peça a foto ao usuário em vez de gerar.",
    );

  const dirigidos = await ia.dirigir(direcaoDoPost(opts));
  // A semente entra no nome do arquivo: gerar de novo não sobrescreve as variações anteriores, que ficam na Biblioteca.
  const semente = Math.floor(Date.now() / 1000);

  return Promise.all(
    dirigidos.map(async (dirigido, indice) => {
      const variant = indice + 1;
      const { conceito, ancora, jpeg, problemas: doTexto } = await pintarVariacao({ ...opts, dirigido, indice }, ia);
      const path = await gravarArquivo("arts", `post${opts.postId}-${opts.formato}-v${variant}-${semente}.jpg`, jpeg, "image/jpeg");
      // A paleta só se mede no visual da casa: a referência, a direção do usuário e a data comemorativa trazem as cores delas.
      const problemas = [...doTexto, ...(await validarArte(jpeg, opts.formato, { paleta: !ancora && !opts.direcao && conceito.paleta === "marca" }))];

      const arte: ArtVariant = { variant, ancora: ancora ? semImagem(ancora) : null, conceito, path, problemas };
      opts.aoFicarPronta?.(arte);

      return arte;
    }),
  );
}

/** O que o diretor de arte recebe de um pedido de artes. */
export const direcaoDoPost = (o: PedidoDeArtes): DirecaoDoPost => ({
  alvo: "post",
  brief: o.brief,
  formato: o.formato,
  headline: o.headline,
  apoio: o.apoio,
  blocos: o.blocos,
  pedido: o.pedido,
  direcao: o.direcao,
  ancoras: o.referencias,
  anexos: o.anexos.length,
  parecidaCom: o.parecidaCom,
});

/**
 * A variação `indice` (de 0) pintada como o app pinta: o conceito com os rótulos que passam no filtro, a âncora da vez,
 * o prompt, a conferência da grafia e a logo. Devolve o JPEG final, ainda sem gravar.
 */
export async function pintarVariacao(o: PedidoDeArtes & { dirigido: Conceito; indice: number }, ia: Pick<IaDaArte, "gerar" | "lerTexto">) {
  const { formato, brief, direcao, referencias, anexos } = o;
  const rotulos = rotulosDoPedido(o.dirigido.rotulos, { fonte: fonteDosRotulos(o), lugares: o.dirigido.lugares, textoDaArte: palavrasDaArte(textosDaArte("feed", o, [])).join("\n") });
  const conceito: Conceito = { ...o.dirigido, rotulos, paleta: paletaDaOcasiao(o.dirigido.paleta, brief) };
  const ancora = referencias.length > 0 ? referencias[o.indice % referencias.length] : undefined;

  const prompt = promptDoPost({ formato, brief, texto: o, conceito, ancora: ancora && semImagem(ancora), anexos: anexos.length, direcao });
  // A conferência lê a arte antes do logo: o logo colado não é texto pedido.
  const pedido = { prompt, formato, referencias: [...(ancora ? [ancora.imagem] : []), ...anexos] };
  const textos = palavrasDaArte(textosDaArte(formato, o, conceito.rotulos));
  const { gerada, problemas } = await gerarConferida(comLembrete(ia, pedido), ia.lerTexto, textos);

  return { conceito, ancora, prompt, jpeg: await aplicarLogo(gerada, formato, conceito.logo), problemas };
}

/**
 * Fluxo "Os dois": a story de verdade da arte escolhida, recomposta em 9:16 a partir dela e conferida como as artes novas,
 * com o texto da arte e os rótulos da arte de feed. `ia` só muda nos testes.
 */
export async function deriveStory(
  opts: TextoDaArte & {
    postId: number;
    brief: Brief;
    chosen: ArtVariant;
  },
  ia: Pick<IaDaArte, "gerar" | "lerTexto"> = IA_DA_OPENAI,
): Promise<{ path: string; problemas: Problema[] }> {
  const { rotulos, logo, paleta } = opts.chosen.conceito ?? { rotulos: [], ...CONCEITO_ANTIGO };
  const textos = textosDaStory(opts, rotulos);
  const pedido = { prompt: promptDaStory({ brief: opts.brief, textos, logo, paleta }), formato: "stories" as const, base: opts.chosen.path };

  const { gerada, problemas: doTexto } = await gerarConferida(comLembrete(ia, pedido), ia.lerTexto, palavrasDaArte(textos));
  const jpeg = await aplicarLogo(gerada, "stories", logo);
  const path = await gravarArquivo("arts", `post${opts.postId}-stories-derived-${Math.floor(Date.now() / 1000)}.jpg`, jpeg, "image/jpeg");
  const medePaleta = !opts.chosen.ancora && !opts.chosen.referencia && paleta === "marca";

  return { path, problemas: [...doTexto, ...(await validarArte(jpeg, "stories", { paleta: medePaleta }))] };
}

/** O texto de onde um rótulo pode sair: o pedido, o brief, a headline, o apoio e os rótulos do conceito escolhido. */
const fonteDosRotulos = (o: { brief: Brief; headline: string; apoio?: string; pedido?: string; parecidaCom?: Conceito }) =>
  [o.pedido, o.brief.tema, o.brief.angulo, o.brief.data, o.headline, o.apoio, ...(o.parecidaCom?.rotulos ?? [])].filter(Boolean).join("\n");

/** A paleta da ocasião vale só na data comemorativa (ADR 0004). Em qualquer outro post, a arte fica na família teal. */
const paletaDaOcasiao = (pedida: Paleta, brief: Brief): Paleta => (brief.ocasiao === "data-comemorativa" ? pedida : "marca");

/** Gera o pedido, e na refação o mesmo pedido com o lembrete da grafia no fim do prompt. */
const comLembrete =
  (ia: Pick<IaDaArte, "gerar">, pedido: Parameters<typeof generateArt>[0]) =>
  (lembrete?: string) =>
    ia.gerar(lembrete ? { ...pedido, prompt: `${pedido.prompt}\n\n${lembrete}` } : pedido);

function semImagem(r: ReferenciaParaGerar): Ancora {
  switch (r.origem) {
    case "biblioteca":
      return { origem: r.origem, id: r.id, arquivo: r.arquivo, leitura: r.leitura };
    case "pedido":
      return { origem: r.origem, arquivo: r.arquivo };
    case "molde":
      return { origem: r.origem, caminho: r.caminho, leitura: r.leitura };
  }
}
