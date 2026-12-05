import { expect, test } from "bun:test";
import fc from "fast-check";
import { headlineDo } from ".";

/** O que o agente grava em posts.headline: o JSON {headline, apoio}. Sem headline, a coluna fica nula. */
const gravadaPeloAgente = fc.option(
  fc.tuple(fc.string({ unit: "grapheme" }), fc.string({ unit: "grapheme" })).map(([headline, apoio]) => ({ coluna: JSON.stringify({ headline, apoio }), headline })),
  { nil: null },
);

/** O pipeline antigo gravava o texto da headline. Um texto que começa com "{" seria ambíguo e fica de fora. */
const textoDoPipelineAntigo = fc.string({ unit: "grapheme", minLength: 1 }).filter((t) => !t.trimStart().startsWith("{"));

test("headline gravada como JSON pelo agente mostra só o texto da headline", () => {
  fc.assert(
    fc.property(gravadaPeloAgente, (gravada) => {
      expect(headlineDo(gravada?.coluna ?? null)).toBe(gravada?.headline ?? null);
    }),
  );
});

test("headline em texto puro, de post antigo, aparece como está", () => {
  fc.assert(
    fc.property(textoDoPipelineAntigo, (texto) => {
      expect(headlineDo(texto)).toBe(texto);
    }),
  );
});
