import { tokens } from "../brand";
import type { Formato as FormatoDoEstudio } from "../../v2/camadas";
import type { Conceito } from "./conceito";
import type { Formato } from "./generate";
import { caixaDoLogo, type LugarDoLogo } from "./lugarDoLogo";
import type { Ancora, Bloco, Brief, Ocasiao, TextoDaArte } from "./pipeline";

/** GLOSSARY, Data comemorativa: a arte usa a família teal da marca ou a paleta da própria data (ADR 0004). */
export const PALETAS = ["marca", "ocasiao"] as const;
export type Paleta = (typeof PALETAS)[number];

const LINHA_DA_COR: Record<Paleta, string> = {
  marca:
    "- Colour family: teal (#2F646A, #63B5AF and their tints and shades), white, off-white #F0EFEA, greys #414141 and #8A8A8A. Photographs may keep their natural colours. No purple, no blue as an accent, no neon.",
  ocasiao:
    "- Colour: the occasion's own palette is allowed, as described in the SCENE, and teal may step back. No neon. The official logo keeps its own colours and is never recoloured.",
};

/**
 * A política de marca de toda imagem que o modelo gera, post ou cena do estúdio. Os posts reais da @emvidros usam vidro 3D,
 * brilho, foto de arquitetura e fundo teal, então isso é permitido; a recusa é inventar o que parece real da empresa (§8.2),
 * mexer no logo ou fugir da paleta. O diretor de arte lê o mesmo bloco.
 */
export const politicaDaMarca = (paleta: Paleta) =>
  `
HARD CONSTRAINTS (brand policy; violating any of these makes the image unusable):
- Do NOT depict identifiable people presented as EM Vidros employees, customers or partners. Generic people must be small, from behind or out of focus.
- Do NOT present anything as a real EM Vidros store, factory, truck, delivered project or product photo; that must be real photography. Aspirational architecture with glass is fine as inspiration.
- Do NOT draw any logo, brand mark or emblem, of EM Vidros or of anyone else. The official logo is placed afterwards by the design team. Ignore the logos that appear in the reference images. The words "EM Vidros" appear only where TEXT IN THE ART asks for them, set in the same typeface as the text around them.
${LINHA_DA_COR[paleta]}
- In a notice to customers (occasion: notice), the brandbook's alert orange #B4552E is allowed for the exception or the alert only.
- Any text must be in correct Brazilian Portuguese, spelled exactly as given. No invented extra text, no lorem ipsum, no fake small print.
`.trim();

/** Uma linha do bloco de texto da arte: o papel dela no prompt e as palavras exatas. */
export type LinhaDaArte = { papel: "Kicker" | "Headline" | "Support line" | "Date" | "Body" | "List" | "Highlight" | "Note" | "Label"; texto: string };

const PAPEL_DO_BLOCO = {
  chamada: "Kicker",
  data: "Date",
  corpo: "Body",
  lista: "List",
  destaque: "Highlight",
  nota: "Note",
} as const satisfies Record<Bloco["papel"], LinhaDaArte["papel"]>;

/** §6.2: o topo e a base da story ficam cobertos pela interface do Instagram. */
const { topPx: TOPO, bottomPx: BASE } = tokens.formats.stories.safeZones;

const TELAS: Record<Formato, { entrega: string; largura: number; altura: number }> = {
  feed: { entrega: "Instagram feed post: a 4:5 portrait canvas, 1080x1350, with 80px margins on all sides", largura: 1080, altura: 1350 },
  stories: {
    entrega: `Instagram story: a 9:16 vertical canvas, 1080x1920, with 80px side margins; the top ${TOPO}px and the bottom ${BASE}px hold no critical element`,
    largura: 1080,
    altura: 1920,
  },
};

const VISUAL_DA_CASA: Record<Paleta, string> = {
  marca:
    "No visual-language image. Use the EM Vidros house look: teal family (#2F646A, #63B5AF) with white and off-white #F0EFEA, one clear focal element, a bold geometric sans headline with strong weight contrast, generous margins and a premium advertising-agency finish.",
  ocasiao:
    "No visual-language image. Use the occasion's palette described in the SCENE, one clear focal element, generous margins and a premium advertising-agency finish.",
};

/** Fração de cima da cena do estúdio que fica vazia para o título e o apoio. A story tem 250 px de zona segura antes do texto. */
const TOPO_LIVRE: Record<FormatoDoEstudio, number> = { feed: 35, story: 42 };

/**
 * O texto que o prompt manda pintar, na ordem do prompt: a chamada acima do título, a headline, a linha de apoio, os
 * outros blocos na ordem deles e os rótulos. A linha de apoio só entra no feed; o resto entra nos dois.
 */
export function textosDaArte(formato: Formato, texto: TextoDaArte, rotulos: readonly string[]): LinhaDaArte[] {
  const linha = (b: Bloco): LinhaDaArte => ({ papel: PAPEL_DO_BLOCO[b.papel], texto: b.texto });
  const comApoio = formato === "feed" && texto.apoio;
  return [
    ...texto.blocos.filter((b) => b.papel === "chamada").map(linha),
    { papel: "Headline", texto: texto.headline },
    ...(comApoio ? [{ papel: "Support line" as const, texto: comApoio }] : []),
    ...texto.blocos.filter((b) => b.papel !== "chamada").map(linha),
    ...rotulos.map((t) => ({ papel: "Label" as const, texto: t })),
  ];
}

/** A story derivada leva as palavras da arte de feed escolhida, apoio, blocos e rótulos inclusive. */
export const textosDaStory = (texto: TextoDaArte, rotulos: readonly string[]) => textosDaArte("feed", texto, rotulos);

/** O que a conferência procura na arte pronta: as mesmas palavras do bloco de texto. */
export const palavrasDaArte = (textos: readonly LinhaDaArte[]) => textos.map((t) => t.texto);

/**
 * O prompt de uma variação, na estrutura do guia do gpt-image-2.6: a entrega, cada imagem com o papel dela, a cena do
 * conceito, o texto exato entre aspas com a tipografia, "nenhum outro texto", a área do logo e a política da marca.
 */
export function promptDoPost(o: {
  formato: Formato;
  brief: Brief;
  texto: TextoDaArte;
  conceito: Conceito;
  /** A imagem que manda na linguagem visual. Sem ela, o visual da casa. */
  ancora?: Ancora;
  /** Quantas imagens do pedido vão depois da âncora. */
  anexos: number;
  /** O estilo que o usuário pediu, em palavras. Manda sobre o visual da âncora. */
  direcao?: string;
}): string {
  const { formato, brief, conceito } = o;
  const textos = textosDaArte(formato, o.texto, conceito.rotulos);
  const { largura, altura } = TELAS[formato];
  const partes = [
    `Design a finished ${TELAS[formato].entrega}, for "EM Vidros", a Brazilian flat-glass and aluminium distributor. It must read as a polished piece from a top advertising agency.`,
    `REFERENCE IMAGES\n${papeisDasImagens(o.ancora, o.anexos, conceito.paleta)}`,
    o.direcao &&
      `CLIENT ART DIRECTION (overrides the visual language of the reference image wherever they conflict; keep the colour family and the agency finish):\n${o.direcao}`,
    `SUBJECT: ${assunto(brief)}`,
    `SCENE:\n${conceito.cena}`,
    blocoDeTexto(textos, conceito.tipografia),
    areaDoLogo(conceito.logo, formato, { largura, altura }),
    politicaDaMarca(conceito.paleta),
  ];

  return partes.filter(Boolean).join("\n\n");
}

/**
 * A story da arte escolhida, numa geração só: o modelo recebe a arte de feed e a recompõe em 9:16, com a mesma cena e o
 * mesmo texto. Sem o pedido explícito de sangrar até a borda, o modelo cola o quadro do feed no meio, com faixas.
 */
export function promptDaStory(o: { brief: Brief; textos: readonly LinhaDaArte[]; logo: LugarDoLogo; paleta: Paleta }): string {
  const fim = 1920 - BASE;
  return `Recompose the attached image as its native Instagram Story. The attached image is an approved Instagram feed post (4:5) by "EM Vidros", a Brazilian flat-glass and aluminium distributor. Subject: ${o.brief.tema}${o.brief.angulo ? `, angle: ${o.brief.angulo}` : ""}.

OUTPUT: a 9:16 vertical story, 1080x1920, designed for vertical from the start.

SAME PIECE: keep the same scene, the same hero element, the same colours, light, typography style and mood. Someone who saw the feed post must recognise it at once as the same campaign.

FULL BLEED: the scene fills the whole 9:16 canvas, edge to edge. Extend the background and the scene upward and downward and rearrange the elements for the tall canvas. Do NOT paste the feed image inside the story. No frame within a frame, no border, no bars or bands above or below, no letterbox, no blurred copy of the post behind it, no card, no rounded rectangle.

SAFE AREAS: Instagram covers the top ${TOPO}px and the bottom ${BASE}px. Nothing written and no key element there; they hold only background. All text sits between y=${TOPO} and y=${fim}, with 80px side margins.

${blocoDeTexto(o.textos, "the same typography, sizes and colours as the feed post, re-laid out for the tall canvas")}

${areaDoLogo(o.logo, "stories", { largura: 1080, altura: 1920 })} Leave out the logo of the feed post.

${politicaDaMarca(o.paleta)}`;
}

/** A cena do estúdio: só a imagem de fundo, sem texto, com a faixa de cima vazia para as camadas de título e apoio. */
export function promptDaCenaDoEstudio(cena: string, formato: FormatoDoEstudio): string {
  return [
    cena,
    `Hard composition rule: the top ${TOPO_LIVRE[formato]}% of the canvas is plain flat #F0EFEA background with nothing drawn on it. Every shape and object stays below that line. Keep the bottom-right corner empty.`,
    "No text, letters, numbers or logo anywhere in the scene: the title, the support line and the logo are added afterwards as separate layers.",
    politicaDaMarca("marca"),
  ].join("\n\n");
}

const ONDE_FICA_O_LOGO: Record<LugarDoLogo, string> = {
  "inferior-direito": "in the bottom-right corner",
  "inferior-centro": "centred at the bottom",
  "topo-centro": "large and centred at the top",
};

/** A área que o prompt pede vazia é a mesma caixa onde `aplicarLogo` cola o logo, com folga em volta. */
function areaDoLogo(lugar: LugarDoLogo, formato: Formato, tela: { largura: number; altura: number }): string {
  const { left, top, width, height } = caixaDoLogo(lugar, formato, tela);
  return `LOGO AREA: the official logo goes ${ONDE_FICA_O_LOGO[lugar]}, in the box from x=${left} to x=${left + width} and from y=${top} to y=${top + height} of the final ${tela.largura}x${tela.altura} canvas. Keep that box and a 40px margin around it clean and calm, with no text and no key element.`;
}

function papeisDasImagens(ancora: Ancora | undefined, anexos: number, paleta: Paleta): string {
  const primeiraExtra = ancora ? 2 : 1;
  const extras =
    anexos === 0
      ? ""
      : `\n${intervalo(primeiraExtra, primeiraExtra + anexos - 1)}: sent by the client in the chat. Use each one for what it shows (a subject or a detail), never as a reason to drop the visual language.`;
  if (!ancora) return `${VISUAL_DA_CASA[paleta]}${extras}`;
  if (ancora.origem === "molde") {
    return `Image 1: the EM Vidros notice template the commercial team approved. Follow its layout system: the light glass background, the large empty logo area at the top, the spaced kicker between two rules, the title pill, the date with the calendar icon, the cards and the final note. Rearrange the blocks for this text, never copy its words. The template's own note: ${ancora.leitura}${extras}`;
  }

  const nota = ancora.origem === "biblioteca" ? ` The EM Vidros team's note on it: ${ancora.leitura}` : " The client attached it to this request to show the look they want.";
  const cor = paleta === "ocasiao" ? "The occasion's palette described in the SCENE replaces its colours." : "Match its colour family.";

  return `Image 1: the visual-language anchor. Match its finish and level of polish. ${cor} The SCENE and the Typography below decide the composition, the background value and the typeface. Never copy its text, subject, layout details or logo.${nota}${extras}`;
}

const intervalo = (de: number, ate: number) => (de === ate ? `Image ${de}` : `Images ${de} to ${ate}`);

const OCASIAO_EM_INGLES: Record<Ocasiao, string> = { aviso: "notice", "data-comemorativa": "commemorative date" };

const assunto = (brief: Brief) =>
  `${brief.tema}${brief.angulo ? `, angle: ${brief.angulo}` : ""}${brief.data ? ` (date: ${brief.data})` : ""} [content pillar: ${brief.pilar}${brief.ocasiao ? `; occasion: ${OCASIAO_EM_INGLES[brief.ocasiao]}` : ""}]`;

function blocoDeTexto(textos: readonly LinhaDaArte[], tipografia: string): string {
  const linhas = textos.map((t) => `${t.papel}: "${t.texto}"`).join("\n");
  return `TEXT IN THE ART (render each item exactly once, verbatim, in Brazilian Portuguese, letter by letter with its accents, no emoji):
${linhas}
Typography and placement: ${tipografia}
No other text anywhere in the image: no extra words, numbers, captions, signage, watermarks or fake small print.`;
}
