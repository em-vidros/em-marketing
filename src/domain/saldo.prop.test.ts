import { expect, setSystemTime, spyOn, test } from "bun:test";
import fc from "fast-check";
import { saldo } from "./saldo";

const CHAVE = "sess-de-teste";
const CINCO_MINUTOS = 5 * 60_000;

const leituraBoa = fc.record({
  ok: fc.constant(true as const),
  disponivel: fc.double({ min: 0, max: 1000, noNaN: true }),
  total: fc.double({ min: 0, max: 1000, noNaN: true }),
  gasto: fc.double({ min: 0, max: 1000, noNaN: true }),
  depositos: fc.array(fc.integer({ min: 1_600_000_000, max: 1_780_000_000 }), { minLength: 1, maxLength: 3 }),
});

const painel =fc.oneof(leituraBoa, fc.record({ ok: fc.constant(false as const), status: fc.constantFrom(401, 403, 429, 500) }));

// Cada leitura acontece mais de 5 minutos depois da anterior, para o painel ser consultado de novo.
// O relógio começa uma semana atrás, e a última leitura guardada já está vencida quando ele volta ao normal.
test("com a chave de sessão, o crédito é o da última leitura boa do painel da OpenAI, e o painel fora do ar não apaga essa leitura", async () => {
  let agora = Date.now() - 7 * 24 * 3_600_000;
  let resposta: Response = new Response(null, { status: 500 });
  const pedidos: string[] = [];
  const rede = spyOn(globalThis, "fetch").mockImplementation((async (_url: string, init?: RequestInit) => {
    pedidos.push(new Headers(init?.headers).get("authorization") ?? "");
    return resposta.clone();
  }) as unknown as typeof fetch);
  try {
    await fc.assert(
      fc.asyncProperty(leituraBoa, fc.array(painel, { maxLength: 4 }), async (primeira, depois) => {
        let ultimaBoa = primeira;
        for (const leitura of [primeira, ...depois]) {
          agora += CINCO_MINUTOS + 1000;
          setSystemTime(agora);
          resposta = leitura.ok
            ? Response.json({
                total_available: leitura.disponivel,
                total_granted: leitura.total,
                total_used: leitura.gasto,
                grants: { data: leitura.depositos.map((effective_at) => ({ effective_at })) },
              })
            : Response.json({ error: { message: "falhou" } }, { status: leitura.status });
          if (leitura.ok) ultimaBoa = leitura;

          const s = await saldo(CHAVE);

          expect(s).toMatchObject({
            estado: "ok",
            origem: "openai",
            disponivel: ultimaBoa.disponivel,
            total: ultimaBoa.total,
            gasto: ultimaBoa.gasto,
            desde: Math.min(...ultimaBoa.depositos) * 1000,
          });
        }
      }),
      { numRuns: 50 },
    );
    expect(new Set(pedidos)).toEqual(new Set([`Bearer ${CHAVE}`]));
  } finally {
    rede.mockRestore();
    setSystemTime();
  }
});
