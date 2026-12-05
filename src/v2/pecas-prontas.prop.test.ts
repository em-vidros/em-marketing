import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import fc from "fast-check";
import { banco, q } from "./banco";
import { pegarPecaPronta, removerPecaPronta } from "./pecas-prontas";
import { pecasProntas } from "./schema";

const STATUS_QUE_AINDA_PUBLICA = ["pending", "publishing"];

const doisDigitos = (n: number) => String(n).padStart(2, "0");

/** A hora em Brasília, que não tem horário de verão desde 2019: UTC menos 3 horas. */
function emBrasilia(ms: number) {
  const local = new Date(ms - 3 * 3_600_000);
  return { dia: local.getUTCDate(), hora: `${doisDigitos(local.getUTCHours())}:${doisDigitos(local.getUTCMinutes())}` };
}

const agendamento = fc.record({
  status: fc.constantFrom("pending", "publishing", "done", "failed", "cancelled"),
  publicaEm: fc.integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2030, 11, 31) }).map((ms) => ms - (ms % 60_000)),
});

test("a peça com agendamento que ainda vai sair fica na Biblioteca e a recusa cita o mais cedo; sem ele, sai", async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(agendamento, { maxLength: 5 }), async (agendamentos) => {
      const [peca] = await banco()
        .insert(pecasProntas)
        .values({ arquivo: "peca-prop.jpg", formato: "feed", texto: "Box temperado", tema: "box", pilar: "PROVA", criadaPor: "u-prop-pecas" })
        .returning();
      const id = peca?.id ?? "";
      for (const { status, publicaEm } of agendamentos) {
        const publishAt = new Date(publicaEm).toISOString().slice(0, 19).replace("T", " ");
        await q`INSERT INTO queue (peca_id, media_type, publish_at, status, jpeg_path) VALUES (${id}, 'IMAGE', ${publishAt}, ${status}, 'peca-prop.jpg')`;
      }

      try {
        const resposta = await removerPecaPronta(banco(), id);
        const naBiblioteca = (await pegarPecaPronta(banco(), id)) !== null;

        const ainda = agendamentos.filter((a) => STATUS_QUE_AINDA_PUBLICA.includes(a.status)).map((a) => a.publicaEm);
        if (ainda.length === 0) {
          expect({ resposta, naBiblioteca }).toEqual({ resposta: "removida", naBiblioteca: false });
          return;
        }
        const maisCedo = emBrasilia(Math.min(...ainda));
        expect(naBiblioteca).toBe(true);
        expect(resposta).toEqual({ agendadaPara: expect.stringMatching(new RegExp(`^${maisCedo.dia} de .*${maisCedo.hora}$`)) });
      } finally {
        await q`DELETE FROM queue WHERE peca_id = ${id}`;
        await banco().delete(pecasProntas).where(eq(pecasProntas.id, id));
      }
    }),
    { numRuns: 40 },
  );
});
