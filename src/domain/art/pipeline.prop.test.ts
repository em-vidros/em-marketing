import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import fc from "fast-check";
import sharp from "sharp";
import { deriveStory, generate3Arts, type Ancora, type ArtVariant, type Brief, type IaDaArte, type ReferenciaParaGerar } from "./pipeline";

const brief: Brief = { pilar: "PROVA", tema: "guarda-corpo de vidro", precisaFotoReal: false };
const HEADLINE = "Vidro certo";

/** Um vermelho fora da paleta: o gate de paleta reprova qualquer arte medida com ele. */
const VERMELHO = "#D02020";

const cenas = {
  feed: await sharp({ create: { width: 1080, height: 1350, channels: 3, background: VERMELHO } }).jpeg().toBuffer(),
  stories: await sharp({ create: { width: 1080, height: 1920, channels: 3, background: VERMELHO } }).jpeg().toBuffer(),
};

const ia: IaDaArte = { gerar: async (pedido) => cenas[pedido.formato], lerTexto: async () => [HEADLINE] };

const temPaleta = (a: { problemas: { regra: string }[] }) => a.problemas.some((p) => p.regra === "§4.1 paleta");

// Cada arte rasteriza a logo oficial com o resvg, que leva perto de 1 s; por isso poucas rodadas e prazo maior.
const PRAZO = 60_000;

const referencia: fc.Arbitrary<ReferenciaParaGerar> = fc.oneof(
  fc.record({ origem: fc.constant("biblioteca" as const), id: fc.uuid(), arquivo: fc.constant("r.png"), leitura: fc.string(), imagem: fc.constant(new Uint8Array([1])) }),
  fc.record({ origem: fc.constant("pedido" as const), arquivo: fc.constant("p.png"), imagem: fc.constant(new Uint8Array([2])) }),
);

describe("gate de paleta", () => {
  test("a paleta da casa só reprova a variação que saiu no visual da casa, sem referência e sem direção da pessoa", async () => {
    const pedido = fc.record({
      referencias: fc.array(referencia, { maxLength: 4 }),
      direcao: fc.string({ minLength: 1 }),
      formato: fc.constantFrom("feed" as const, "stories" as const),
    });
    await fc.assert(
      fc.asyncProperty(pedido, async ({ referencias, direcao: pedida, formato }) => {
        for (const direcao of [undefined, pedida]) {
          const artes = await generate3Arts({ postId: 990_101, brief, formato, headline: HEADLINE, direcao, referencias, anexos: [] }, ia);
          for (const a of artes) rmSync(a.path, { force: true });

          expect(artes.map(temPaleta)).toEqual(artes.map((a) => a.ancora === null && direcao === undefined));
        }
      }),
      { numRuns: 4 },
    );
  }, PRAZO);

  test("a story derivada só passa pelo gate de paleta quando a arte escolhida não veio de referência", async () => {
    const ancora: fc.Arbitrary<Ancora | null | undefined> = fc.oneof(
      fc.constant(null),
      fc.constant(undefined),
      referencia.map(({ imagem: _, ...a }) => a),
    );
    const escolhida = fc.record({ ancora, idAntigo: fc.oneof(fc.constant(undefined), fc.uuid()) });
    await fc.assert(
      fc.asyncProperty(escolhida, async ({ ancora, idAntigo }) => {
        const chosen: ArtVariant = { variant: 1, path: "data/arts/escolhida.jpg", problemas: [], ...(ancora !== undefined && { ancora }), ...(idAntigo && { referencia: idAntigo }) };

        const story = await deriveStory({ postId: 990_102, brief, headline: HEADLINE, chosen }, ia);
        rmSync(story.path, { force: true });

        expect(temPaleta(story)).toBe(!ancora && !idAntigo);
      }),
      { numRuns: 5 },
    );
  }, PRAZO);
});
