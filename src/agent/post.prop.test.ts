import { expect, test } from "bun:test";
import fc from "fast-check";
import type { Brief } from "../domain/art/pipeline";
import { q } from "../v2/banco";
import { abrirConversa, criarPost, postDaConversa, type Arte } from "./post";

const brief: Brief = { pilar: "PROVA", tema: "box temperado", precisaFotoReal: false };
const HEADLINE = { headline: "O temperado quebra em grãos.", apoio: "" };

const ancora = fc.oneof(
  fc.record({ origem: fc.constant("biblioteca" as const), id: fc.uuid(), arquivo: fc.constant("r.png"), leitura: fc.string() }),
  fc.record({ origem: fc.constant("pedido" as const), arquivo: fc.constant("p.png") }),
);

/** Uma arte como ficou em posts.arts em cada época: com estilo, com o id da referência, com a âncora ou como foto do banco. */
const arteGravada: fc.Arbitrary<{ style?: string; referencia?: string | null; ancora?: unknown; foto?: true }> = fc.oneof(
  fc.record({ style: fc.oneof(fc.constant("foto-real"), fc.string()) }),
  fc.record({ referencia: fc.oneof(fc.uuid(), fc.constant(null)) }),
  fc.record({ ancora: fc.option(ancora) }),
  fc.constant({ foto: true as const }),
);

const fotoDoBanco = (g: { style?: string; foto?: true }) => g.foto === true || g.style === "foto-real";
const veioDeReferencia = (a: Arte) => !("foto" in a) && (!!a.ancora || !!a.referencia);

test("um post de qualquer época volta dizendo de cada arte se ela veio de uma referência, para a story saber se pula o gate de paleta", async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(arteGravada, { minLength: 1, maxLength: 3 }), async (gravadas) => {
      const conversaId = `antigo-${crypto.randomUUID()}`;
      await abrirConversa(conversaId, "post");
      const { postId } = await criarPost(conversaId, brief, "feed");
      const arts = gravadas.map((g, i) => ({ variant: i + 1, path: `v${i + 1}.jpg`, problemas: [], ...g }));
      await q`UPDATE posts SET headline = ${JSON.stringify(HEADLINE)}, arts = ${JSON.stringify(arts)} WHERE id = ${postId}`;

      const post = await postDaConversa(conversaId);

      const lidas = post?.etapa === "artes" ? post.artes : [];
      expect(lidas.map((a) => ["foto" in a, veioDeReferencia(a)])).toEqual(gravadas.map((g) => [fotoDoBanco(g), !fotoDoBanco(g) && (!!g.ancora || !!g.referencia)]));
    }),
    { numRuns: 40 },
  );
});
