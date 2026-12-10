import { expect, test } from "bun:test";
import sharp from "sharp";
import { aplicarLogo } from "./logo";
import { caixaDoLogo } from "./lugarDoLogo";
import { promptDoPost } from "./prompt";

type Caixa = { left: number; top: number; width: number; height: number };

const FEED = { largura: 1080, altura: 1350 };
const CANTO = caixaDoLogo("inferior-direito", "feed", FEED);
/** O canto oposto, à esquerda, onde nada pode aparecer. */
const ESPELHO: Caixa = { ...CANTO, left: FEED.largura - CANTO.left - CANTO.width };

const fundo = (cor: string) => sharp({ create: { width: 1080, height: 1350, channels: 3, background: cor } }).jpeg().toBuffer();

/** Os pixels de luminância de um retângulo. `stats()` ignora o `extract()` encadeado, por isso a conta é feita aqui. */
const luz = async (img: Buffer, caixa: Caixa) => [...(await sharp(img).extract(caixa).greyscale().raw().toBuffer())];

/** Desvio de luminância num retângulo: zero é fundo liso, acima disso tem logo desenhada. */
async function agitacao(img: Buffer, caixa: Caixa) {
  const px = await luz(img, caixa);
  const media = px.reduce((a, b) => a + b, 0) / px.length;
  return Math.sqrt(px.reduce((a, b) => a + (b - media) ** 2, 0) / px.length);
}

test("a logo oficial entra no canto pedido e não suja o resto da arte", async () => {
  const arte = await aplicarLogo(await fundo("#F0EFEA"), "feed");
  expect(await agitacao(arte, CANTO)).toBeGreaterThan(20);
  expect(await agitacao(arte, ESPELHO)).toBeLessThan(2);
});

test("a caixa do canto é a marca visível, sem a margem transparente do SVG, dentro dos 12% a 16% do §3.7", async () => {
  const arte = await aplicarLogo(await fundo("#F0EFEA"), "feed");
  const bordas = [
    { ...CANTO, width: 4 },
    { ...CANTO, left: CANTO.left + CANTO.width - 4, width: 4 },
    { ...CANTO, height: 4 },
    { ...CANTO, top: CANTO.top + CANTO.height - 4, height: 4 },
  ];
  for (const borda of bordas) expect(Math.min(...(await luz(arte, borda)))).toBeLessThan(200);
  expect(CANTO.width / FEED.largura).toBeGreaterThanOrEqual(0.12);
  expect(CANTO.width / FEED.largura).toBeLessThanOrEqual(0.16);
});

test("fundo teal médio recebe o selo teal escuro com a logo toda branca", async () => {
  const px = await luz(await aplicarLogo(await fundo("#3FA9A0"), "feed"), CANTO);
  expect(px.filter((v) => v > 230).length).toBeGreaterThan(1500);
  expect(Math.min(...px)).toBeLessThan(90);
});

test("fundo escuro recebe a versão branca: o texto VIDROS fica claro", async () => {
  const arte = await aplicarLogo(await fundo("#1F4A4F"), "feed");
  expect(Math.max(...(await luz(arte, CANTO)))).toBeGreaterThan(220);
});

test("a versão sai do fundo do canto, não da arte inteira", async () => {
  const metade = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#F0EFEA" } })
    .composite([{ input: { create: { width: 1080, height: 400, channels: 3, background: "#1F4A4F" } }, left: 0, top: 950 }])
    .jpeg()
    .toBuffer();
  const arte = await aplicarLogo(metade, "feed");
  expect(Math.max(...(await luz(arte, CANTO)))).toBeGreaterThan(220);
});

test("o logo grande do topo entra centrado, abaixo da zona segura no story, no mesmo retângulo que o prompt pede vazio", async () => {
  const feed = await aplicarLogo(await fundo("#F0EFEA"), "feed", "topo-centro");
  const caixa = caixaDoLogo("topo-centro", "feed", FEED);
  expect(caixa).toEqual({ left: 400, top: 80, width: 280, height: 198 });
  const conceito = { resumo: "", cena: "", tipografia: "", rotulos: [], logo: "topo-centro" as const, paleta: "marca" as const, lugares: [] };
  const prompt = promptDoPost({ formato: "feed", brief: { pilar: "MARCA", tema: "Feriado" }, texto: { headline: "Feriado", blocos: [] }, conceito, anexos: 0 });
  expect(prompt).toContain("from x=400 to x=680 and from y=80 to y=278");
  expect(await agitacao(feed, caixa)).toBeGreaterThan(20);
  expect(await agitacao(feed, CANTO)).toBeLessThan(2);

  const story = await sharp({ create: { width: 1080, height: 1920, channels: 3, background: "#F0EFEA" } }).jpeg().toBuffer();
  const doStory = caixaDoLogo("topo-centro", "stories", { largura: 1080, altura: 1920 });
  expect(doStory.top).toBe(290);
  expect(await agitacao(await aplicarLogo(story, "stories", "topo-centro"), doStory)).toBeGreaterThan(20);
});
