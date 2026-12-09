import sharp, { type Sharp } from "sharp";
import { FORMATOS, type Formato } from "../../v2/camadas";
import { tokens } from "../brand";
import type { Formato as FormatoDoPost } from "./generate";

const geracao = (formato: Formato, largura: number, altura: number) => ({
  largura,
  altura,
  tamanho: `${largura}x${altura}`,
  left: (largura - FORMATOS[formato].largura) / 2,
  top: (altura - FORMATOS[formato].altura) / 2,
});

/**
 * O tamanho pedido ao modelo de imagem: a proporção exata do formato, lados múltiplos de 16, 8 px mais largo.
 * A arte final é o recorte do meio, em `left` e `top`, sem reamostrar: cada pixel do modelo vai inteiro para a arte.
 */
export const GERACAO = { feed: geracao("feed", 1088, 1360), story: geracao("story", 1088, 1936) } as const;

export const doEstudio = (formato: FormatoDoPost): Formato => (formato === "stories" ? "story" : "feed");

/** A arte final de dentro da imagem do modelo, ainda sem perdas. Outro tamanho é erro: reamostrar borraria a arte. */
export async function recortarDaGeracao(imagem: Uint8Array, formato: Formato): Promise<Sharp> {
  const { width, height } = await sharp(imagem).metadata();
  const { largura, altura, tamanho, left, top } = GERACAO[formato];
  if (width !== largura || height !== altura) throw new Error(`O modelo de imagem devolveu ${width}x${height}, e o pedido foi ${tamanho}.`);

  return sharp(imagem).extract({ left, top, width: FORMATOS[formato].largura, height: FORMATOS[formato].altura });
}

/** A arte no tamanho do modelo, com a borda repetida em volta, para a edição devolver cada pixel no mesmo lugar. */
export function estenderAteAGeracao(arte: Uint8Array, formato: Formato): Sharp {
  const { left, top } = GERACAO[formato];
  const { largura, altura } = FORMATOS[formato];

  return sharp(arte).resize(largura, altura, { fit: "fill" }).extend({ left, right: left, top, bottom: top, extendWith: "copy" });
}

/** A única codificação de arte, cena e imagem publicada, com os números de `output` em brand/tokens.json. */
export const emJpeg = (imagem: Sharp) =>
  imagem.toColorspace("srgb").jpeg({ quality: tokens.output.quality, chromaSubsampling: tokens.output.chromaSubsampling, mozjpeg: tokens.output.mozjpeg });
