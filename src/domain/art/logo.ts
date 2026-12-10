import { Resvg } from "@resvg/resvg-js";
import sharp, { type OverlayOptions } from "sharp";
import { readFileSync } from "node:fs";
import { emJpeg } from "./arquivo";
import { caixaDoLogo, type LugarDoLogo } from "./lugarDoLogo";

/**
 * A logo oficial entra por código, nunca pelo modelo de imagem: ele redesenhava a marca e copiava as
 * versões antigas que aparecem nas referências do Instagram. Os SVGs são os do pacote oficial
 * (brand/assets/logo, conferidos com scripts/sync-assets.ts).
 */
const branca = readFileSync("brand/assets/logo/emvidros-branca.svg", "utf8");

/**
 * A logo branca oficial mantém o emblema em teal, que some sobre fundo teal. A versão toda branca é a mesma
 * geometria com todo preenchimento em branco, como o símbolo "EM Branco" do pacote oficial.
 */
const todaBranca = branca.replace(/fill:(rgb\([^)]*\)|url\(#[^)]*\))/g, "fill:white");

const SVG = {
  cor: readFileSync("brand/assets/logo/emvidros-oficial.svg"),
  branca: Buffer.from(todaBranca),
} as const;

/** Selo dos posts reais: teal profundo com cantos arredondados, para a logo branca ler sobre teal médio. A folga é a área de proteção do §3.3. */
const SELO = { cor: "#2F646A", padding: 28, raio: 16 } as const;

// Os SVGs da logo e do selo não têm texto. Sem isto, cada `new Resvg` varre as fontes do sistema: 250 a 350 ms no macOS.
const SEM_FONTES = { loadSystemFonts: false } as const;

/** O SVG oficial tem margem transparente em volta da marca: a caixa pedida é a da parte visível, que sai recortada. */
async function rasterizar(variante: keyof typeof SVG, caixa: { width: number; height: number }): Promise<Buffer> {
  const inteiro = new Resvg(SVG[variante], { fitTo: { mode: "width", value: Math.ceil(caixa.width / 0.6) }, font: SEM_FONTES }).render().asPng();
  return sharp(await sharp(inteiro).trim().toBuffer()).resize({ width: caixa.width, height: caixa.height, fit: "fill" }).png().toBuffer();
}

/** Luminância média de 0 a 1 de um retângulo da arte. A conta é no pixel: `stats()` ignora o `extract()` encadeado. */
async function luminancia(img: Buffer, area: { left: number; top: number; width: number; height: number }): Promise<number> {
  const px = await sharp(img).extract(area).greyscale().raw().toBuffer();
  let soma = 0;
  for (const v of px) soma += v;
  return soma / px.length / 255;
}

const colar = (arte: Buffer, camadas: OverlayOptions[]) => emJpeg(sharp(arte).composite(camadas)).toBuffer();

/** Cola a logo oficial no lugar pedido e devolve a arte em JPEG. A versão sai do fundo daquele lugar. */
export async function aplicarLogo(arte: Buffer, formato: "feed" | "stories", lugar: LugarDoLogo = "inferior-direito"): Promise<Buffer> {
  const { width, height } = await sharp(arte).metadata();
  if (!width || !height) throw new Error("Arte sem dimensão para aplicar a logo.");

  const caixa = caixaDoLogo(lugar, formato, { largura: width, altura: height });
  const { left, top, width: largura, height: altura } = caixa;
  const luz = await luminancia(arte, caixa);
  // Fundo claro: colorida. Escuro: toda branca. Meio-tom (teal médio, foto): branca dentro do selo, para não sumir.
  if (luz >= 0.62) return colar(arte, [{ input: await rasterizar("cor", caixa), left, top }]);
  if (luz < 0.35) return colar(arte, [{ input: await rasterizar("branca", caixa), left, top }]);
  const { padding, raio, cor } = SELO;
  const w = largura + padding * 2;
  const h = altura + padding * 2;
  const selo = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${raio}" fill="${cor}"/></svg>`);
  // O selo cresce para fora a partir da posição da logo, mas nunca passa da borda da arte.
  const seloLeft = Math.min(Math.max(left - padding, 16), width - w - 16);
  const seloTop = Math.min(top - padding, height - h - 16);
  return colar(arte, [
    { input: new Resvg(selo, { font: SEM_FONTES }).render().asPng(), left: seloLeft, top: seloTop },
    { input: await rasterizar("branca", caixa), left: seloLeft + padding, top: seloTop + padding },
  ]);
}
