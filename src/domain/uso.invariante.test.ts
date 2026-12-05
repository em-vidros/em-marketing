import { afterEach, expect, setSystemTime, test } from "bun:test";
import fc from "fast-check";
import { q } from "../v2/banco";
import { custoDe } from "./precos";
import { informar } from "./saldo";
import { registrarUso, resumoDoUso, type Uso } from "./uso";

/**
 * O custo que a tela de uso soma é o mesmo que cada chamada gravou, no dia de São Paulo de cada chamada.
 * O SQL acha o dia com "UTC menos 3 horas"; a tela monta os 30 dias com o Intl em America/Sao_Paulo. As duas
 * contas precisam cair no mesmo dia para toda chamada, inclusive as das 21h às 23h59, que em UTC já são o dia seguinte.
 */

afterEach(() => setSystemTime());

const diaSP = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" });
const DIA = 86_400_000;

const chamada = fc.record({
  antes: fc.integer({ min: 0, max: 45 * DIA }),
  modelo: fc.constantFrom("gpt-6-luna", "claude-sonnet-5-5", "gpt-image-2.6-sunburst", "modelo-fora-da-tabela"),
  entrada: fc.nat(400_000),
  saida: fc.nat(50_000),
  imagens: fc.nat(3),
});

let ano = 2100;

test("o total do mês e o custo de cada um dos 30 dias somam o custo gravado de cada chamada daquele dia", async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(chamada, { minLength: 1, maxLength: 15 }), fc.integer({ min: 0, max: 364 * DIA }), async (chamadas, noAno) => {
      // Cada rodada num ano só dela: as linhas das outras rodadas e da suíte ficam fora do mês e dos 30 dias.
      const agora = Date.UTC(ano++, 0, 1) + noAno;
      const gravadas = chamadas.map((c) => ({ em: agora - c.antes, uso: { origem: "invariante", ...c } satisfies Uso }));
      for (const { em, uso } of gravadas) {
        setSystemTime(new Date(em));
        await registrarUso(uso, null);
      }
      setSystemTime();

      const resumo = await resumoDoUso(agora);
      const contadas = gravadas.filter(({ uso }) => uso.entrada + uso.saida + uso.imagens > 0);
      const custo = (linhas: typeof contadas) => linhas.reduce((s, { uso }) => s + (custoDe(uso) ?? 0), 0);
      const doMes = contadas.filter(({ em }) => diaSP.format(em).startsWith(resumo.mes));

      expect(resumo.mes).toBe(diaSP.format(agora).slice(0, 7));
      expect(resumo.totalDoMes.chamadas).toBe(doMes.length);
      expect(resumo.totalDoMes.custo).toBeCloseTo(custo(doMes), 9);
      for (const d of resumo.porDia) expect(d.custo).toBeCloseTo(custo(contadas.filter(({ em }) => diaSP.format(em) === d.dia)), 9);
    }),
    { numRuns: 60, seed: 2100 },
  );
});

test("o saldo informado guarda o milissegundo exato, que é a fronteira do gasto contado depois dele", async () => {
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: Date.UTC(2000, 0, 1), max: Date.UTC(2099, 11, 31) }), async (agora) => {
      const m = await informar({ tipo: "deposito", valor: 1 }, "invariante@emvidros.com.br", agora);
      await q`DELETE FROM movimentos_do_saldo WHERE id = ${m.id}`;
      expect(m.em).toBe(agora);
    }),
    { numRuns: 200, seed: 2000 },
  );
});
