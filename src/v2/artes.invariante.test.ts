import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import fc from "fast-check";
import { estudioDeTeste } from "../../test/estudio";
import { gravarEdicao, pegarArte } from "./artes";
import { AJUSTES_NEUTROS, camadasIniciais } from "./camadas";
import { artes } from "./schema";

/**
 * A versão de uma arte é o `atualizadaEm` em milissegundos: o editor manda no If-Match e gravarEdicao só grava
 * se a arte ainda está nela. O invariante: toda gravação aceita deixa uma versão nova, maior que todas as
 * anteriores, e toda gravação sobre uma versão velha é recusada. Vale com o relógio parado, repetido ou voltando,
 * que é o que dois servidores com relógios um pouco diferentes, ou duas gravações no mesmo milissegundo, produzem.
 */

const { banco } = estudioDeTeste();
const INICIO = Date.UTC(2031, 0, 1);

afterEach(() => setSystemTime());

async function arteNova(): Promise<{ id: string; versao: Date }> {
  const plano = { cena: "", titulo: "Título", apoio: null, display: false, fundoEscuro: false };
  const em = new Date(INICIO);
  const [arte] = await banco
    .insert(artes)
    .values({ pedido: "Uma arte", formato: "feed", cena: "cena.jpg", promptDaCena: "", referencias: [], camadas: camadasIniciais("feed", plano), criadaPor: "u-versao", criadaEm: em, atualizadaEm: em })
    .returning();
  return { id: arte!.id, versao: arte!.atualizadaEm };
}

const comTitulo = (texto: string) => ({ camadas: camadasIniciais("feed", { cena: "", titulo: texto, apoio: null, display: false, fundoEscuro: false }), ajustes: AJUSTES_NEUTROS });

describe("versão da arte", () => {
  test("duas gravações no mesmo milissegundo: a segunda, sobre a versão de antes da primeira, é recusada", async () => {
    const { id, versao } = await arteNova();
    setSystemTime(new Date(INICIO));

    const daAna = await gravarEdicao(banco, id, comTitulo("Da Ana"), versao);
    const doBeto = await gravarEdicao(banco, id, comTitulo("Do Beto"), versao);

    expect(daAna).toHaveProperty("arte");
    expect(doBeto).toHaveProperty("conflito");
    expect((await pegarArte(banco, id))!.camadas.find((c) => c.id === "titulo")).toMatchObject({ texto: "Da Ana" });
  });

  test("com qualquer relógio, a gravação sobre a versão atual cria uma versão maior que todas, e a sobre uma velha é recusada", async () => {
    const passo = fc.record({ relogio: fc.integer({ min: -3, max: 3 }), sobre: fc.oneof(fc.constant("atual" as const), fc.nat(10)) });

    await fc.assert(
      fc.asyncProperty(fc.array(passo, { minLength: 1, maxLength: 12 }), async (passos) => {
        const { id, versao } = await arteNova();
        const versoes = [versao.getTime()];
        let relogio = INICIO;

        for (const [n, { relogio: delta, sobre }] of passos.entries()) {
          relogio += delta;
          setSystemTime(new Date(relogio));
          const atual = versoes.at(-1)!;
          const base = sobre === "atual" || versoes.length === 1 ? atual : versoes[sobre % (versoes.length - 1)]!;
          const r = await gravarEdicao(banco, id, comTitulo(`Passo ${n}`), new Date(base));

          if (base !== atual) {
            expect(r).toHaveProperty("conflito");
            continue;
          }
          if (!r || !("arte" in r)) throw new Error(`a gravação sobre a versão atual foi recusada no passo ${n}`);
          expect(r.arte.atualizadaEm.getTime()).toBeGreaterThan(Math.max(...versoes));
          versoes.push(r.arte.atualizadaEm.getTime());
        }
      }),
      { numRuns: 60, seed: 2031 },
    );
  });
});
