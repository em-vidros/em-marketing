import { expect, test } from "bun:test";
import fc from "fast-check";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ParteAprovacao } from "../tipos";
import { CartaoAprovacao } from "./CartaoAprovacao";

/** Um publish_at completo, em UTC ou com o fuso de São Paulo, como o modelo manda. */
const publishAt = fc
  .tuple(fc.date({ min: new Date("2020-01-01T00:00:00Z"), max: new Date("2035-12-31T23:59:59Z"), noInvalidDate: true }), fc.constantFrom("Z", "-03:00", "+00:00"))
  .map(([data, fuso]) => data.toISOString().replace("Z", fuso));

/** O provedor manda a entrada da tool em pedaços: no meio do stream, publish_at é qualquer prefixo da data. */
const publishAtPelaMetade = publishAt.chain((completo) => fc.nat(completo.length).map((n) => completo.slice(0, n)));

test("o cartão de agendar desenha qualquer pedaço da data que o stream já mandou, sem quebrar nem mostrar data inválida", () => {
  fc.assert(
    fc.property(publishAtPelaMetade, fc.constantFrom("IMAGE", "STORIES"), (publish_at, media_type) => {
      const parte = { type: "tool-agendar_publicacao", toolCallId: "c1", state: "input-streaming", input: { publish_at, media_type } } as ParteAprovacao;

      const html = renderToStaticMarkup(createElement(CartaoAprovacao, { parte, respondida: false, responder: () => {} }));

      expect(html).toContain("Agendar a publicação?");
      expect(html.toLowerCase()).not.toMatch(/inválida|invalid/);
    }),
  );
});
