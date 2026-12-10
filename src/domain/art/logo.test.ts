import { expect, test } from "bun:test";
import sharp from "sharp";
import { aplicarLogo } from "./logo";
import { caixaDoLogo } from "./lugarDoLogo";
import { promptDoPost } from "./prompt";

const fundo = (cor: string) => sharp({ create: { width: 1080, height: 1350, channels: 3, background: cor } }).jpeg().toBuffer();

/** Os pixels de luminância de um retângulo. `stats()` ignora o `extract()` encadeado, por isso a conta é feita aqui. */
const luz = async (img: Buffer, left: number, top: number, width: number, height: number) =>
  [...(await sharp(img).extract({ left, top, width, height }).greyscale().raw().toBuffer())];

/** Desvio de luminância num retângulo: zero é fundo liso, acima disso tem logo desenhada. */
async function agitacao(img: Buffer, left: number, top: number) {
  const px = await luz(img, left, top, 190, 158);
  const media = px.reduce((a, b) => a + b, 0) / px.length;
  return Math.sqrt(px.reduce((a, b) => a + (b - media) ** 2, 0) / px.length);
}

test("a logo oficial entra no canto pedido e não suja o resto da arte", async () => {
  const arte = await aplicarLogo(await fundo("#F0EFEA"), "feed");
  expect(await agitacao(arte, 1080 - 64 - 190, 1350 - 64 - 158)).toBeGreaterThan(20);
  expect(await agitacao(arte, 64, 1350 - 64 - 158)).toBeLessThan(2);
});

test("fundo teal médio recebe o selo teal escuro com a logo toda branca", async () => {
  const arte = await aplicarLogo(await fundo("#3FA9A0"), "feed");
  const px = await luz(arte, 1080 - 64 - 190, 1350 - 64 - 158, 190, 158);
  expect(px.filter((v) => v > 230).length).toBeGreaterThan(1500);
  expect(Math.min(...px)).toBeLessThan(90);
});

test("fundo escuro recebe a versão branca: o texto VIDROS fica claro", async () => {
  const arte = await aplicarLogo(await fundo("#1F4A4F"), "feed");
  expect(Math.max(...(await luz(arte, 1080 - 64 - 190, 1350 - 64 - 158, 190, 158)))).toBeGreaterThan(220);
});

test("a versão sai do fundo do canto, não da arte inteira", async () => {
  const metade = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#F0EFEA" } })
    .composite([{ input: { create: { width: 1080, height: 400, channels: 3, background: "#1F4A4F" } }, left: 0, top: 950 }])
    .jpeg()
    .toBuffer();
  const arte = await aplicarLogo(metade, "feed");
  expect(Math.max(...(await luz(arte, 1080 - 64 - 190, 1350 - 64 - 158, 190, 158)))).toBeGreaterThan(220);
});

test("o logo grande do topo entra centrado, abaixo da zona segura no story, no mesmo retângulo que o prompt pede vazio", async () => {
  const feed = await aplicarLogo(await fundo("#F0EFEA"), "feed", "topo-centro");
  const caixa = caixaDoLogo("topo-centro", "feed", { largura: 1080, altura: 1350 });
  expect(caixa).toEqual({ left: 400, top: 64, width: 280, height: 233 });
  const conceito = { resumo: "", cena: "", tipografia: "", rotulos: [], logo: "topo-centro" as const, paleta: "marca" as const, lugares: [] };
  const prompt = promptDoPost({ formato: "feed", brief: { pilar: "MARCA", tema: "Feriado" }, texto: { headline: "Feriado", blocos: [] }, conceito, anexos: 0 });
  expect(prompt).toContain("from x=400 to x=680 and from y=64 to y=297");
  expect(await agitacao(feed, 400 + 45, 64 + 37)).toBeGreaterThan(20);
  expect(await agitacao(feed, 1080 - 64 - 190, 1350 - 64 - 158)).toBeLessThan(2);

  const story = await sharp({ create: { width: 1080, height: 1920, channels: 3, background: "#F0EFEA" } }).jpeg().toBuffer();
  const { top } = caixaDoLogo("topo-centro", "stories", { largura: 1080, altura: 1920 });
  expect(top).toBe(290);
  expect(await agitacao(await aplicarLogo(story, "stories", "topo-centro"), 400 + 45, top + 37)).toBeGreaterThan(20);
});
