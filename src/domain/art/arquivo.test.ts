import { afterEach, describe, expect, test } from "bun:test";
import OpenAI from "openai";
import sharp, { type Sharp } from "sharp";
import { openaiFalsa } from "../../../test/openaiFalsa";
import { FORMATOS, type Formato } from "../../v2/camadas";
import { iaDaOpenAI, editarComMascara } from "../../v2/ia";
import { remendar } from "../../v2/separar";
import { generateArt } from "./generate";
import { aplicarLogo } from "./logo";

/** Onde a arte final começa na imagem do modelo: 1088x1360 para 1080x1350, 1088x1936 para 1080x1920. */
const RECORTE: Record<Formato, { left: number; top: number }> = { feed: { left: 4, top: 5 }, story: { left: 4, top: 8 } };

/** Blocos de 16 px de cores sem ordem: um deslocamento de 1 px ou uma reamostragem borra cada borda de bloco. */
function padrao(largura: number, altura: number) {
  const px = Buffer.alloc(largura * altura * 3);
  for (let y = 0; y < altura; y++) {
    for (let x = 0; x < largura; x++) {
      const cor = Math.imul((x >> 4) + 1, 73856093) ^ Math.imul((y >> 4) + 1, 19349663);
      px.set([cor & 0xff, (cor >> 8) & 0xff, (cor >> 16) & 0xff], (y * largura + x) * 3);
    }
  }

  return sharp(px, { raw: { width: largura, height: altura, channels: 3 } });
}

type Regiao = { left: number; top: number; width: number; height: number };

/** Diferença média por canal, de 0 a 255, entre a mesma região de duas imagens. */
async function diferenca(a: Uint8Array | Sharp, b: Uint8Array | Sharp, regiao: Regiao) {
  const pixels = (imagem: Uint8Array | Sharp) => (imagem instanceof Uint8Array ? sharp(imagem) : imagem).extract(regiao).removeAlpha().raw().toBuffer();
  const [pa, pb] = await Promise.all([pixels(a), pixels(b)]);
  let soma = 0;
  for (let i = 0; i < pa.length; i++) soma += Math.abs(pa[i]! - pb[i]!);

  return soma / pa.length;
}

let rede: Awaited<ReturnType<typeof openaiFalsa>> | undefined;
afterEach(() => rede?.restaurar());

describe("arquivo da arte", () => {
  const casos = [
    { nome: "post de feed", formato: "feed", gerar: async () => aplicarLogo(await generateArt({ prompt: "Teste", formato: "feed" }), "feed") },
    { nome: "post de story", formato: "story", gerar: async () => aplicarLogo(await generateArt({ prompt: "Teste", formato: "stories" }), "stories") },
    { nome: "cena do estúdio no feed", formato: "feed", gerar: () => iaDaOpenAI(async () => "sk-teste").gerarCena("Teste", "feed") },
    { nome: "cena do estúdio na story", formato: "story", gerar: () => iaDaOpenAI(async () => "sk-teste").gerarCena("Teste", "story") },
  ] as const;

  for (const { nome, formato, gerar } of casos) {
    test(`${nome}: a arte é o recorte do meio da imagem do modelo, sem reamostrar, num JPEG 4:4:4`, async () => {
      rede = await openaiFalsa({ imagem: (largura, altura) => padrao(largura, altura).png().toBuffer() });
      const { largura, altura } = FORMATOS[formato];
      const arte = await gerar();

      expect(await sharp(arte).metadata()).toMatchObject({ width: largura, height: altura, format: "jpeg", chromaSubsampling: "4:4:4" });
      // O topo fica longe da logo, que entra no canto de baixo.
      const doModelo = padrao(largura + 2 * RECORTE[formato].left, altura + 2 * RECORTE[formato].top).extract({ ...RECORTE[formato], width: largura, height: altura });
      expect(await diferenca(arte, doModelo, { left: 0, top: 0, width: largura, height: 1000 })).toBeLessThan(3);
    });
  }

  test("a edição com máscara devolve cada pixel da arte no mesmo lugar, e a máscara cai sobre a área", async () => {
    const area = { x: 200, y: 300, largura: 400, altura: 160 };
    const arte = await padrao(1080, 1350).jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer();
    const mascaras: Buffer[] = [];
    // O modelo falso devolve a imagem que recebeu: uma edição que não mudou nada.
    const cliente = new OpenAI({
      apiKey: "sk-teste",
      fetch: async (url, init) => {
        const pedido = await new Request(url, init).formData();
        const [imagem, mascara] = [pedido.get("image"), pedido.get("mask")];
        if (!(imagem instanceof File) || !(mascara instanceof File)) throw new Error("O pedido de edição veio sem imagem ou sem máscara.");
        mascaras.push(Buffer.from(await mascara.arrayBuffer()));

        return Response.json({ data: [{ b64_json: Buffer.from(await imagem.arrayBuffer()).toString("base64") }] });
      },
    });

    const editada = await remendar(arte, await editarComMascara(cliente, arte, "feed", [area], "Teste"), [area], "feed");

    const { data: alfa, info } = await sharp(mascaras[0]).extractChannel("alpha").raw().toBuffer({ resolveWithObject: true });
    const transparentes = [...alfa.keys()].filter((i) => alfa[i] === 0).map((i) => [i % info.width, Math.floor(i / info.width)] as const);
    const [xs, ys] = [transparentes.map(([x]) => x), transparentes.map(([, y]) => y)];
    expect({ x: Math.min(...xs), y: Math.min(...ys), largura: Math.max(...xs) - Math.min(...xs) + 1, altura: Math.max(...ys) - Math.min(...ys) + 1 }).toEqual({
      x: area.x + RECORTE.feed.left,
      y: area.y + RECORTE.feed.top,
      largura: area.largura,
      altura: area.altura,
    });
    expect(await diferenca(editada, arte, { left: area.x, top: area.y, width: area.largura, height: area.altura })).toBeLessThan(3);
  });
});
