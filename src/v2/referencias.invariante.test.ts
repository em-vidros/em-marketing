import { expect, test } from "bun:test";
import { and, eq, isNull } from "drizzle-orm";
import fc from "fast-check";
import sharp from "sharp";
import { estudioDeTeste } from "../../test/estudio";
import { guardarNaBiblioteca, removerReferencia, restaurarReferencia } from "./referencias";
import { referencias } from "./schema";

/**
 * Um arquivo é no máximo uma referência ativa na Biblioteca, e guardar, remover e restaurar nunca falham por isso.
 * O índice referencias_arquivo_ativa garante a primeira parte; o modelo abaixo confere que nenhuma ordem das ações
 * da tela, ao mesmo tempo, chega a um estado que o índice recusaria com erro 500.
 */

const estudio = { ...estudioDeTeste(), ia: { lerReferencia: async () => ({ leitura: "Fundo verde chapado.", pilares: [] }) } };

test("guardar, remover e restaurar ao mesmo tempo o mesmo arquivo deixam no máximo uma referência ativa e nunca dão erro", async () => {
  const op = fc.constantFrom("guardar" as const, "remover" as const, "restaurar" as const);

  await fc.assert(
    fc.asyncProperty(fc.array(fc.array(op, { minLength: 1, maxLength: 4 }), { minLength: 1, maxLength: 4 }), async (lotes) => {
      const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#2F646A" } }).png().toBuffer();
      const arquivo = await estudio.arquivos.salvar(new Uint8Array(png), "png");
      const ids = new Set<string>();
      const rodar = async (o: (typeof lotes)[number][number]) => {
        if (o === "guardar") {
          const r = await guardarNaBiblioteca(estudio, arquivo, "u-ref");
          if (r) ids.add(r.referencia.id);
          return;
        }
        for (const id of ids) await (o === "remover" ? removerReferencia(estudio.banco, id) : restaurarReferencia(estudio.banco, id));
      };

      for (const lote of lotes) {
        await Promise.all(lote.map(rodar));
        const ativas = await estudio.banco.select().from(referencias).where(and(eq(referencias.arquivo, arquivo), isNull(referencias.removidaEm)));
        expect(ativas.length).toBeLessThanOrEqual(1);
      }
      expect(ids.size).toBeLessThanOrEqual(1);
    }),
    { numRuns: 40, seed: 2025 },
  );
});
