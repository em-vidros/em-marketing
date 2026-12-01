import { expect, test } from "bun:test";
import fc from "fast-check";
import { semMarkdown } from "./texto";

const palavra = fc.string({ unit: fc.constantFrom(..."abcdefghijklmnopqrstuvwxyzçãéó0123456789"), minLength: 1, maxLength: 8 });

/** Como o modelo enfeita uma palavra no resumo. A imagem não tem texto para a prévia. */
const enfeitada = fc.oneof(
  palavra.map((p) => ({ md: p, texto: [p] })),
  palavra.map((p) => ({ md: `**${p}**`, texto: [p] })),
  palavra.map((p) => ({ md: `__${p}__`, texto: [p] })),
  palavra.map((p) => ({ md: `*${p}*`, texto: [p] })),
  palavra.map((p) => ({ md: `_${p}_`, texto: [p] })),
  palavra.map((p) => ({ md: `\`${p}\``, texto: [p] })),
  palavra.map((p) => ({ md: `~~${p}~~`, texto: [p] })),
  palavra.map((p) => ({ md: `[${p}](https://emvidros.com.br/box)`, texto: [p] })),
  palavra.map((p) => ({ md: `![${p}](/media/abc)`, texto: [] })),
);

const MARCADORES = ["", "# ", "### ", "> ", "- ", "* ", "+ ", "1. ", "2) "];

const linha = fc
  .tuple(fc.constantFrom(...MARCADORES), fc.array(enfeitada, { minLength: 1, maxLength: 5 }))
  .map(([marcador, palavras]) => ({ md: marcador + palavras.map((p) => p.md).join(" "), texto: palavras.flatMap((p) => p.texto) }));

test("a prévia de um resumo em Markdown mostra só as palavras, na ordem, sem a marcação", () => {
  fc.assert(
    fc.property(fc.array(linha, { minLength: 1, maxLength: 4 }), (linhas) => {
      const md = linhas.map((l) => l.md).join("\n");

      expect(semMarkdown(md)).toBe(linhas.flatMap((l) => l.texto).join(" "));
    }),
  );
});
