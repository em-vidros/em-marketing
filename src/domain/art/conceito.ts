import type OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import { z } from "zod";
import { MODELO_DE_TEXTO } from "../../openai";
import { Plano, type Formato as FormatoDoEstudio } from "../../v2/camadas";
import { publicoDoBrief } from "../publico";
import type { Formato } from "./generate";
import type { Bloco, Brief, Ocasiao, ReferenciaParaGerar } from "./pipeline";
import { LUGARES_DO_LOGO } from "./lugarDoLogo";
import { PALETAS, politicaDaMarca } from "./prompt";

/** GLOSSARY.md, Conceito: a ideia visual de uma variação, decidida antes da imagem. */
export const Conceito = z.object({
  resumo: z.string().describe("Uma frase curta em português do Brasil que a equipe lê ao lado da arte."),
  cena: z.string().describe("Em inglês: a metáfora, o elemento principal, a composição, a luz, a paleta e os elementos gráficos. Sem o texto da arte."),
  tipografia: z.string().describe("Em inglês: como a headline, a linha de apoio, os blocos e os rótulos são compostos e onde ficam."),
  rotulos: z.array(z.string()).describe("Até 3 textos de até 3 palavras, cada um copiado do pedido, do brief, da headline ou do apoio."),
  logo: z.enum(LUGARES_DO_LOGO).describe("Onde o código cola o logo oficial depois. A cena deixa esse lugar vazio."),
  paleta: z.enum(PALETAS).describe("marca, ou ocasiao só numa data comemorativa: a cena usa as cores da própria data."),
  lugares: z.array(z.string()).describe("Os nomes dos lugares reais que a cena mostra, como a pesquisa achou. Vazia sem lugar real."),
});
export type Conceito = z.infer<typeof Conceito>;

/** Os campos que os conceitos gravados antes do lugar do logo e da paleta não têm. */
export const CONCEITO_ANTIGO = { logo: "inferior-direito", paleta: "marca", lugares: [] } as const satisfies Pick<Conceito, "logo" | "paleta" | "lugares">;

/** O conceito de uma cena do estúdio: só a imagem, porque o texto entra por código, como camada. */
export const ConceitoDaCena = Conceito.pick({ resumo: true, cena: true });
export type ConceitoDaCena = z.infer<typeof ConceitoDaCena>;

/** As 3 variações de um post, cada uma com o seu conceito, na ordem das variações. */
export type TresConceitos = readonly [Conceito, Conceito, Conceito];

/** O que o diretor de arte decide para uma cena do estúdio: o conceito e o texto de partida das camadas. */
export type CenaDirigida = { conceito: ConceitoDaCena; plano: Plano };

/**
 * O pedido ao diretor de arte. `ancoras` são as imagens que guiam o visual, cada uma com a leitura da equipe quando há;
 * no post, a variação i usa a âncora i, em rodízio quando vêm menos de 3.
 */
export type DirecaoDeArte =
  | {
      alvo: "post";
      brief: Brief;
      formato: Formato;
      headline: string;
      apoio?: string;
      blocos: readonly Bloco[];
      /** As palavras da pessoa, quando o post nasceu de um pedido em linguagem natural. */
      pedido?: string;
      /** O estilo que a pessoa pediu. Manda sobre o visual das âncoras. */
      direcao?: string;
      ancoras: readonly ReferenciaParaGerar[];
      /** Quantas imagens do pedido vão ao modelo de imagem depois da âncora, como assunto ou detalhe. */
      anexos: number;
      /** "Mais como esta": as 3 variações mantêm o núcleo deste conceito e mudam uma coisa cada. */
      parecidaCom?: Conceito;
    }
  | { alvo: "cena"; pedido: string; formato: FormatoDoEstudio; ancoras: readonly ReferenciaParaGerar[] };

export type DirecaoDoPost = Extract<DirecaoDeArte, { alvo: "post" }>;
export type DirecaoDaCena = Extract<DirecaoDeArte, { alvo: "cena" }>;

export const MAXIMO_DE_ROTULOS = 3;
export const PALAVRAS_POR_ROTULO = 3;

const ConceitosDoPost = z.object({ variacao_1: Conceito, variacao_2: Conceito, variacao_3: Conceito });

const ArteDirigida = Plano.extend({ conceito: ConceitoDaCena });

const PAPEL = `
Você é o diretor de arte da EM Vidros, distribuidora brasileira de vidro plano e alumínio. Antes de qualquer imagem, você decide o conceito: a ideia visual que um modelo de imagem vai pintar. O código cuida do texto exato, do logo e das regras da marca. Você cuida da ideia.

Como pensar um conceito:
- Comece pela ideia, não pelo estilo. Pergunte o que o público precisa entender ou sentir com este tema e ache uma imagem que diga isso sem legenda: uma metáfora visual, uma comparação lado a lado, um detalhe técnico ampliado, um objeto do dia a dia da obra, um dado que vira gráfico.
- Um foco só. Cada conceito tem um elemento principal que o olho encontra primeiro, e todo o resto serve a ele.
- Um objeto icônico com espaço em volta vale mais que uma cena cheia. Se a ideia precisa de cinco coisas no quadro, ela ainda não está pronta.
- O texto e o elemento principal não disputam o mesmo lugar: decida o que o olho lê primeiro.
- Seja concreto. Diga o que aparece, de que material, em que ângulo, onde fica no quadro, de onde vem a luz e que cor domina. "Moderno, limpo, premium" não é conceito. "Uma lâmina de vidro temperado se desfazendo em grãos arredondados, suspensa em diagonal sobre fundo teal profundo, luz rasante da esquerda acendendo as arestas" é.
- Elementos gráficos são bem-vindos quando servem à ideia: cards, ícones, selos, gráficos e mockups de tela ou de ficha técnica. Descreva cada um como uma peça pronta, com forma, posição, material e acabamento, nunca como "ícones modernos".
- A imagem de referência dá a linguagem visual: acabamento, nível de polimento e família de cor. O conceito muda a ideia, não a linguagem. Quando a pessoa pediu um estilo, o estilo dela manda sobre a referência.
- Sem referência, siga o visual da casa: família teal, branco e off-white, um foco claro, tipografia geométrica forte, margens generosas.
- Nunca escreva clichê de banco de imagem: aperto de mão, lâmpada de ideia, globo, engrenagem, foguete, pessoa sorrindo para a câmera.

Regras da marca, que o modelo de imagem também recebe e que nenhum conceito quebra:
${politicaDaMarca("marca")}
`.trim();

const DO_POST = `
Você escreve os conceitos das 3 variações de um post de Instagram.
- As 3 diferem de verdade em metáfora, elemento principal e composição. Duas versões da mesma ideia com outra cor ou outro ângulo contam como uma.
- Cada variação tem a sua imagem de referência, dita no pedido. Escreva o conceito de cada variação para a referência dela.
- As 3 não podem parecer da mesma série. Pelo menos uma tem fundo claro e outra, fundo escuro, e cada uma usa uma família de letra diferente: sans geométrica, serifada editorial ou um destaque manuscrito. A referência manda no acabamento, no polimento e na família de cor; a claridade do fundo e a letra podem mudar para cumprir esta regra.

Cada conceito tem:
- resumo: uma frase curta em português do Brasil, sem jargão de design, para a equipe entender a ideia de relance. Exemplo: "A lâmina temperada se desfaz em grãos para mostrar que não corta."
- cena: em inglês, o que o modelo de imagem pinta: a metáfora, o elemento principal, a composição no quadro do formato, a luz, a paleta e os elementos gráficos. Não escreva o texto da arte aqui; ele entra pelo bloco de texto. Até 120 palavras.
- tipografia: em inglês, como a headline, a linha de apoio, os blocos e os rótulos são compostos e onde ficam: peso, tamanho relativo, alinhamento, cor e a relação com o elemento principal. Não repita as palavras do texto.
- rotulos: até 3 textos curtos de até 3 palavras, pintados em cards, selos ou gráficos. Cada rótulo é um fato que já está escrito no pedido, no brief, na headline ou na linha de apoio, copiado como está. Nada de número, prazo, preço, norma ou promessa que não esteja escrito ali. O código descarta o rótulo que não achar no texto. Rótulo bom traz um fato que o texto da arte ainda não diz; o código descarta o rótulo cujas palavras já estão todas no texto. Na dúvida, deixe a lista vazia.
- logo: o lugar do logo oficial, que o código cola depois. topo-centro, grande, no aviso; inferior-centro nas composições simétricas, como as de data comemorativa; inferior-direito nos outros casos. A cena deixa esse lugar vazio.
- paleta: marca, ou ocasiao só quando o brief diz que é data comemorativa. Com ocasiao, a cena usa as cores e a linguagem da data, como a aquarela quente da Páscoa ou o vermelho e o verde do Natal, e o teal pode sair.
- lugares: os nomes dos lugares reais que a cena mostra, como você achou na pesquisa. Lista vazia quando a cena não mostra lugar real.

- Quando o pedido cita uma cidade, um lugar ou um evento real, pesquise antes de escrever os conceitos. Use o que achar para nomear os lugares conhecidos e dizer como eles são: a forma, o material, a cor, a hora em que costumam ser fotografados. Sem lugar ou evento real no pedido, não pesquise.
- Quando o brief diz que o post é um aviso e a imagem é o molde do aviso, siga o sistema dele: fundo claro de vidro com placas teal translúcidas nas bordas, logo grande no topo, a chamada em caixa alta espaçada entre dois fios, o título numa pílula teal com letra branca, a data grande ao lado de um ícone de calendário, as unidades num cartão claro, a exceção numa faixa de destaque e a nota final com um ícone de check. As 3 variações mudam a ordem, o peso e o arranjo dos blocos, não o sistema, e a regra de fundo claro e escuro não vale. O destaque pode usar o laranja de atenção do brandbook, #B4552E.
`.trim();

const DA_CENA = `
Você escreve o conceito da cena de fundo de uma arte do estúdio. A cena vai sem texto: o título, o apoio e o logo entram depois, como camadas.
- O terço de cima da cena fica vazio, em off-white chapado, porque o título entra ali. O elemento principal e todo o resto ficam da metade para baixo, e o canto inferior direito fica livre para o logo.
- resumo: uma frase curta em português do Brasil, sem jargão de design, para a equipe entender a ideia de relance.
- cena: em inglês, o que o modelo de imagem pinta: a metáfora, o elemento principal, a composição, a luz, a paleta e os elementos gráficos, sem nenhuma letra. Até 120 palavras.
- titulo: o título da arte em português do Brasil, com até 8 palavras, sem ponto de exclamação e sem emoji.
- apoio: uma frase de apoio com até 16 palavras, ou null.
`.trim();

const OCASIAO_NO_PEDIDO: Record<Ocasiao, string> = {
  aviso: "Este post é um aviso: conta ao cliente como as unidades vão funcionar.",
  "data-comemorativa": "Este post é de data comemorativa: a paleta pode ser a da própria data.",
};

/** O que a variação muda quando a pessoa pede mais como uma arte: uma coisa por variação, nesta ordem. */
const UMA_MUDANCA = ["a composição", "a luz", "o tratamento da tipografia"] as const;

/**
 * O diretor de arte: decide o conceito de cada variação antes da imagem. No post devolve os 3 conceitos, um por variação;
 * no estúdio, o conceito da cena e o texto de partida das camadas. Os rótulos voltam como o modelo escreveu: quem pinta
 * filtra com `rotulosDoPedido`.
 */
export function dirigirArte(direcao: DirecaoDoPost, cliente: OpenAI): Promise<TresConceitos>;
export function dirigirArte(direcao: DirecaoDaCena, cliente: OpenAI): Promise<CenaDirigida>;
export async function dirigirArte(direcao: DirecaoDeArte, cliente: OpenAI): Promise<TresConceitos | CenaDirigida> {
  const conteudo = [{ type: "input_text" as const, text: pedidoAoDiretor(direcao) }, ...imagensDasAncoras(direcao.ancoras)];
  const chamada = {
    model: MODELO_DE_TEXTO,
    reasoning: { effort: "medium" as const },
    prompt_cache_key: `em-vidros-diretor-${direcao.alvo}`,
    input: [{ role: "user" as const, content: conteudo }],
  };

  if (direcao.alvo === "post") {
    // A pesquisa na web é cobrada por chamada; o diretor só pesquisa quando o pedido cita lugar ou evento real.
    const resposta = await cliente.responses.parse({
      ...chamada,
      instructions: `${PAPEL}\n\n${DO_POST}`,
      tools: [{ type: "web_search" }],
      text: { format: zodTextFormat(ConceitosDoPost, "conceitos") },
    });
    if (!resposta.output_parsed) throw new Error("O diretor de arte não devolveu os conceitos.");
    const { variacao_1, variacao_2, variacao_3 } = resposta.output_parsed;

    return [variacao_1, variacao_2, variacao_3];
  }

  const resposta = await cliente.responses.parse({ ...chamada, instructions: `${PAPEL}\n\n${DA_CENA}`, text: { format: zodTextFormat(ArteDirigida, "cena_dirigida") } });
  if (!resposta.output_parsed) throw new Error("O diretor de arte não devolveu o conceito da cena.");
  const { conceito, ...plano } = resposta.output_parsed;

  return { conceito, plano };
}

/** O texto do pedido ao diretor de arte. As imagens vão depois dele, na ordem das âncoras. */
export function pedidoAoDiretor(direcao: DirecaoDeArte): string {
  if (direcao.alvo === "cena") return [`Formato: ${direcao.formato}.`, `Pedido: ${direcao.pedido}`, referenciasDoPedido(direcao.ancoras, null)].join("\n\n");

  const { brief } = direcao;
  const partes = [
    `Formato: ${direcao.formato === "feed" ? "feed, 4:5 (1080x1350)" : "story, 9:16 (1080x1920)"}.`,
    `Brief: tema "${brief.tema}"${brief.angulo ? `, ângulo "${brief.angulo}"` : ""}${brief.data ? `, data "${brief.data}"` : ""}, pilar ${brief.pilar}, público ${publicoDoBrief(brief)}.`,
    brief.ocasiao && OCASIAO_NO_PEDIDO[brief.ocasiao],
    direcao.pedido && `Pedido da pessoa: ${direcao.pedido}`,
    textoParaODiretor(direcao),
    direcao.direcao && `Direção de arte da pessoa, que manda sobre o visual das referências:\n${direcao.direcao}`,
    referenciasDoPedido(direcao.ancoras, direcao.parecidaCom ? null : 3),
    direcao.anexos > 0 && `A pessoa também mandou ${direcao.anexos} imagem(ns) que o modelo de imagem recebe depois da referência, como assunto ou detalhe. Você não as vê; a cena pode pedir que o assunto delas apareça.`,
    direcao.parecidaCom && pedidoDeParecidas(direcao.parecidaCom),
  ];

  return partes.filter(Boolean).join("\n\n");
}

/** O texto da arte inteiro, com o papel de cada parte, para o conceito saber o que a arte já diz. */
function textoParaODiretor({ headline, apoio, blocos }: DirecaoDoPost): string {
  const linhas = [`Headline: "${headline}"`, apoio && `Linha de apoio: "${apoio}"`, ...blocos.map((b) => `Bloco ${b.papel}: "${b.texto}"`)];
  return linhas.filter(Boolean).join("\n");
}

/**
 * Os rótulos que podem ir para a arte: até 3, de até 3 palavras, cada um achado no texto de origem sem contar acento,
 * maiúscula e pontuação, ou no nome de um lugar real da cena quando não tem número. O rótulo cujas palavras já estão
 * todas no texto da arte sai, porque repete o que a arte diz. O que não passa sai, sem tentar consertar: um rótulo
 * inventado nunca chega ao modelo de imagem.
 */
export function rotulosDoPedido(rotulos: readonly string[], o: { fonte: string; lugares: readonly string[]; textoDaArte: string }): string[] {
  const naFonte = ` ${normalizar(o.fonte)} `;
  const nosLugares = o.lugares.map((l) => ` ${normalizar(l)} `);
  const daArte = new Set(normalizar(o.textoDaArte).split(" "));
  const cabem = rotulos.map((r) => r.trim()).filter((r) => {
    const palavras = normalizar(r).split(" ").filter(Boolean);
    const trecho = ` ${palavras.join(" ")} `;
    const temOrigem = naFonte.includes(trecho) || (!/\d/.test(r) && nosLugares.some((l) => l.includes(trecho)));
    const repete = palavras.every((p) => daArte.has(p));

    return palavras.length > 0 && palavras.length <= PALAVRAS_POR_ROTULO && temOrigem && !repete;
  });

  return [...new Set(cabem)].slice(0, MAXIMO_DE_ROTULOS);
}

const normalizar = (texto: string) =>
  texto
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** As linhas que dizem qual imagem é de qual variação. `variacoes` null: uma arte só, ou as 3 sobre a mesma imagem. */
function referenciasDoPedido(ancoras: readonly ReferenciaParaGerar[], variacoes: number | null): string {
  if (ancoras.length === 0) return "Sem imagem de referência: siga o visual da casa.";
  const linhas = ancoras.map((a, i) => `Imagem ${i + 1}: ${deOndeVem(a)}`);
  const ordem =
    variacoes === null
      ? []
      : Array.from({ length: variacoes }, (_, i) => `A variação ${i + 1} segue a imagem ${(i % ancoras.length) + 1}.`);

  return [...linhas, ...ordem].join("\n");
}

function deOndeVem(a: ReferenciaParaGerar): string {
  switch (a.origem) {
    case "biblioteca":
      return `referência da Biblioteca. Leitura da equipe: ${a.leitura}`;
    case "pedido":
      return "a pessoa colou no pedido para mostrar o visual que quer. Ninguém leu.";
    case "molde":
      return `o molde do aviso, que o comercial aprovou. ${a.leitura}`;
  }
}

function pedidoDeParecidas(escolhido: Conceito): string {
  const mudancas = UMA_MUDANCA.map((m, i) => `A variação ${i + 1} muda só ${m}.`).join(" ");
  return `A pessoa gostou deste conceito e quer mais como ele. As 3 variações usam a mesma referência dele.
${JSON.stringify(escolhido)}
Mantenha a metáfora, o elemento principal e os rótulos. ${mudancas} No resumo, diga o que mudou em relação ao conceito escolhido.`;
}

function imagensDasAncoras(ancoras: readonly ReferenciaParaGerar[]) {
  return ancoras.map((a) => ({ type: "input_image" as const, detail: "high" as const, image_url: `data:image/jpeg;base64,${Buffer.from(a.imagem).toString("base64")}` }));
}
