import { describe, expect, spyOn, test } from "bun:test";
import { and, eq, isNull } from "drizzle-orm";
import fc from "fast-check";
import sharp from "sharp";
import { estudioDeTeste } from "../../test/estudio";
import { PILARES, type Pilar } from "../domain/art/pipeline";
import { CRIADA_PELA_CASA, escolherReferencias, guardarNaBiblioteca, referenciasParaGerar } from "./referencias";
import { referencias } from "./schema";

const OFF_WHITE = [0xf0, 0xef, 0xea];

const byte = fc.integer({ min: 0, max: 255 });

const pngLiso = (largura: number, altura: number) =>
  sharp({ create: { width: largura, height: altura, channels: 3, background: "#2F646A" } })
    .png()
    .toBuffer();

/** Um `sortear` que devolve os valores sorteados pelo fast-check, em ciclo. */
function sorteador(valores: readonly number[]) {
  let i = 0;
  return () => valores[i++ % valores.length] ?? 0;
}

const servePilar = (pilares: readonly Pilar[], pilar: Pilar) => pilares.length === 0 || pilares.includes(pilar);

const ativasArb = fc
  .array(fc.record({ daCasa: fc.boolean(), dia: fc.integer({ min: 1, max: 60 }), pilares: fc.subarray([...PILARES]) }), { minLength: 1, maxLength: 8 })
  .map((geradas) =>
    geradas.map(({ daCasa, dia, pilares }, i) => ({
      id: `r${i}`,
      pilares,
      criadaPor: daCasa ? CRIADA_PELA_CASA : "u-ana",
      criadaEm: new Date(Date.UTC(2026, 0, dia)),
    })),
  );

const escolhaArb = fc.record({
  ativas: ativasArb,
  recentes: fc.array(fc.array(fc.integer({ min: 0, max: 9 }).map((i) => `r${i}`), { maxLength: 3 }), { maxLength: 5 }),
  pilar: fc.constantFrom(...PILARES),
  sorteios: fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 1, maxLength: 10 }),
});

describe("escolha de referências, para qualquer Biblioteca", () => {
  test("sem marcadas, a primeira é a mais nova que a equipe subiu, por mais novos que sejam os posts da casa", () => {
    fc.assert(
      fc.property(escolhaArb, ({ ativas, recentes, pilar, sorteios }) => {
        const daEquipe = ativas.filter((r) => r.criadaPor !== CRIADA_PELA_CASA);
        fc.pre(daEquipe.length > 0);
        const maisNova = Math.max(...daEquipe.map((r) => r.criadaEm.getTime()));

        const [primeira] = escolherReferencias({ ativas, recentes, pilar, sortear: sorteador(sorteios) });

        expect(primeira?.criadaPor).not.toBe(CRIADA_PELA_CASA);
        expect(primeira?.criadaEm.getTime()).toBe(maisNova);
      }),
    );
  });

  test("entre as livres, toda referência que serve ao pilar, inclusive a sem pilar, vem antes das que não servem", () => {
    fc.assert(
      fc.property(escolhaArb, ({ ativas, recentes, pilar, sorteios }) => {
        const ordem = escolherReferencias({ ativas, recentes, pilar, sortear: sorteador(sorteios) });
        const usadas = new Set(recentes.flat());
        const fixa = ativas.some((r) => r.criadaPor !== CRIADA_PELA_CASA) ? ordem[0] : undefined;
        const livres = ordem.filter((r) => r !== fixa && !usadas.has(r.id));

        const servem = livres.map((r) => servePilar(r.pilares, pilar));

        expect(servem).toEqual(servem.toSorted((a, b) => Number(b) - Number(a)));
      }),
    );
  });
});

describe("carregar as referências para a geração", () => {
  test("a cor que chega ao modelo é a da imagem pintada sobre o off-white da marca, com qualquer transparência", async () => {
    const estudio = estudioDeTeste();

    await fc.assert(
      fc.asyncProperty(
        fc.record({ largura: fc.integer({ min: 1, max: 24 }), altura: fc.integer({ min: 1, max: 24 }), cor: fc.tuple(byte, byte, byte), alfa: byte }),
        async ({ largura, altura, cor, alfa }) => {
          await estudio.banco.delete(referencias);
          const [r, g, b] = cor;
          const png = await sharp({ create: { width: largura, height: altura, channels: 4, background: { r, g, b, alpha: alfa / 255 } } })
            .png()
            .toBuffer();
          await estudio.banco.insert(referencias).values({ arquivo: await estudio.arquivos.salvar(png, "png"), leitura: "transparente", criadaPor: "u-ana" });

          const [carregada] = await referenciasParaGerar(estudio, { pilar: "PROVA", n: 1 });
          const { data } = await sharp(carregada?.imagem).raw().toBuffer({ resolveWithObject: true });

          const esperada = cor.map((canal, i) => (canal * alfa + (OFF_WHITE[i] ?? 0) * (255 - alfa)) / 255);
          const maiorDesvio = Math.max(...[...data].map((valor, i) => Math.abs(valor - (esperada[i % 3] ?? 0))));
          expect(maiorDesvio).toBeLessThanOrEqual(4);
        },
      ),
      { numRuns: 40 },
    );
  });

  test("referências sem arquivo ou que não abrem ficam de fora, e as boas seguintes completam as n na ordem da fila", async () => {
    const estudio = estudioDeTeste();
    const png = await pngLiso(4, 4);
    const silenciar = spyOn(console, "error").mockImplementation(() => {});
    const arquivoDe = {
      boa: () => estudio.arquivos.salvar(png, "png"),
      "sem-arquivo": async () => `${crypto.randomUUID()}.png`,
      "nao-abre": () => estudio.arquivos.salvar(new TextEncoder().encode("não é imagem"), "png"),
    };

    try {
      await fc.assert(
        fc.asyncProperty(
          fc.record({ estados: fc.array(fc.constantFrom("boa", "sem-arquivo", "nao-abre"), { minLength: 1, maxLength: 6 }), n: fc.integer({ min: 1, max: 4 }) }),
          async ({ estados, n }) => {
            await estudio.banco.delete(referencias);
            const fila: { id: string; boa: boolean }[] = [];
            for (const estado of estados) {
              const [criada] = await estudio.banco
                .insert(referencias)
                .values({ arquivo: await arquivoDe[estado](), leitura: estado, criadaPor: "u-ana" })
                .returning();
              fila.push({ id: criada?.id ?? "", boa: estado === "boa" });
            }

            const carregadas = await referenciasParaGerar(estudio, { pilar: "PROVA", escolha: { marcadas: fila.map((r) => r.id), coladas: [] }, n });

            const esperadas = fila.filter((r) => r.boa).slice(0, n);
            expect(carregadas.map((r) => (r.origem === "biblioteca" ? r.id : r.arquivo))).toEqual(esperadas.map((r) => r.id));
          },
        ),
        { numRuns: 40 },
      );
    } finally {
      silenciar.mockRestore();
    }
  });
});

test("cliques simultâneos em Guardar no mesmo arquivo deixam uma referência ativa só, e só o clique que a pôs na Biblioteca oferece desfazer", async () => {
  const estudio = estudioDeTeste();
  const png = await pngLiso(4, 4);

  await fc.assert(
    fc.asyncProperty(
      fc.record({ antes: fc.constantFrom("nenhuma", "removida", "ativa"), esperas: fc.array(fc.integer({ min: 0, max: 4 }), { minLength: 2, maxLength: 6 }) }),
      async ({ antes, esperas }) => {
        const arquivo = await estudio.arquivos.salvar(png, "png");
        if (antes !== "nenhuma") {
          await estudio.banco.insert(referencias).values({ arquivo, leitura: "antiga", criadaPor: "u-ana", removidaEm: antes === "removida" ? new Date() : null });
        }
        // Cada clique espera um número sorteado de microtarefas na leitura da IA, para variar o entrelaçamento.
        const iaDoClique = (espera: number) => ({
          lerReferencia: async () => {
            for (let i = 0; i < espera; i++) await null;
            return { leitura: "lida agora", pilares: [] };
          },
        });

        const guardadas = await Promise.all(esperas.map((espera) => guardarNaBiblioteca({ ...estudio, ia: iaDoClique(espera) }, arquivo, "u-ana")));
        const ativas = await estudio.banco
          .select({ id: referencias.id })
          .from(referencias)
          .where(and(eq(referencias.arquivo, arquivo), isNull(referencias.removidaEm)));

        expect(ativas).toHaveLength(1);
        expect(guardadas.map((g) => g?.referencia.id)).toEqual(esperas.map(() => ativas[0]?.id));
        expect(guardadas.filter((g) => g?.criada)).toHaveLength(antes === "ativa" ? 0 : 1);
      },
    ),
    { numRuns: 40 },
  );
});
