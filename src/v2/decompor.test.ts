import { expect, test } from "bun:test";
import sharp from "sharp";
import { FORMATOS } from "./camadas";
import { decomporArte, type BlocoLido } from "./decompor";

const { largura, altura } = FORMATOS.feed;
const FUNDO = "#F0EFEA";
const TINTA = "#414141";
const ICONE = "#2F646A";

const retangulo = (x: number, y: number, w: number, h: number, cor: string) =>
  ({ input: { create: { width: w, height: h, channels: 3 as const, background: cor } }, left: x, top: y });

const corEm = async (imagem: Uint8Array, x: number, y: number) => {
  const { data } = await sharp(imagem).extract({ left: x, top: y, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
  return `#${[...data.subarray(0, 3)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
};
const perto = (a: string, b: string) => [1, 3, 5].every((i) => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) < 12);

// Pega os dois defeitos do spike: a arte que o modelo redesenhou inteira tomando o lugar da original (o ícone fora
// da máscara sumia) e a caixa que o modelo dá curta, deixando o fim da linha pintado na cena.
test("só a área do texto sai da arte, inclusive a tinta além da caixa que o modelo deu, e o texto vira camada", async () => {
  const arte = await sharp({ create: { width: largura, height: altura, channels: 3, background: FUNDO } })
    .composite([retangulo(100, 200, 500, 60, TINTA), retangulo(800, 800, 60, 60, ICONE)])
    .jpeg({ quality: 100 })
    .toBuffer();
  const lido: BlocoLido = { tipo: "texto", texto: "Vidro temperado", x: 100, y: 200, largura: 400, altura: 60, linhas: 1, cor: TINTA, peso: 600, familia: "sem-serifa", alinhamento: "esquerda" };
  const semNada = await sharp({ create: { width: largura, height: altura, channels: 3, background: FUNDO } }).png().toBuffer();

  const { cena, camadas } = await decomporArte({ lerArte: async () => [lido], apagarAreas: async () => semNada }, arte, "feed");

  expect(perto(await corEm(cena, 300, 230), FUNDO)).toBe(true);
  expect(perto(await corEm(cena, 580, 230), FUNDO)).toBe(true);
  expect(perto(await corEm(cena, 830, 830), ICONE)).toBe(true);
  expect(camadas).toMatchObject([{ tipo: "texto", texto: "Vidro temperado", fonte: "Poppins", peso: 600, cor: TINTA, x: 100 }]);
});
