import { afterEach, expect, setSystemTime, test } from "bun:test";
import { simulateReadableStream, type UIMessage } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { AINDA_RESPONDENDO, mensagensDaConversa } from "../agent/conversas";
import { primeira } from "../db";
import { q } from "../v2/banco";
import { rotaDeChat } from "./chat";

/**
 * O invariante do turno: uma mensagem que o servidor aceitou (200) está no histórico quando tudo termina. O turno grava
 * o histórico inteiro no fim, então dois turnos vivos na mesma conversa apagam um o do outro. O aluguel do turno
 * vence em 330 s; no servidor do Docker nada mata um turno que passa disso, como uma publicação que espera a Meta.
 */

afterEach(() => setSystemTime());

type Chunk = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>["stream"] extends ReadableStream<infer C> ? C : never;

const uso = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };
const responde = (texto: string) => ({
  stream: simulateReadableStream<Chunk>({
    chunks: [
      { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: texto },
      { type: "text-end", id: "t" },
      { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage: uso },
    ],
  }),
});

const usuario = { id: "usuario-do-turno", email: "ana@emvidros.com.br", nome: "Ana", admin: false };
const doUsuario = (id: string, texto: string): UIMessage => ({ id, role: "user", parts: [{ type: "text", text: texto }] });

/** Espera a condição por até 3 s. Devolve se ela valeu, e quem chama decide o que fazer quando não vale. */
async function quando(condicao: () => Promise<boolean>): Promise<boolean> {
  for (let i = 0; i < 60; i++) {
    if (await condicao()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

test("um turno que passa do aluguel continua dono da conversa, e a mensagem aceita depois dele não some do histórico", async () => {
  const portao = Promise.withResolvers<void>();
  let chamadas = 0;
  const modelo = new MockLanguageModelV4({
    doStream: async () => {
      if (chamadas++ > 0) return responde("Curta.");
      await portao.promise;
      return responde("Longa.");
    },
  });
  const rota = rotaDeChat({ resolverModelo: () => modelo });
  const id = `turno-longo-${crypto.randomUUID()}`;
  const pedir = (m: UIMessage) => rota(new Request("http://localhost/api/chat", { method: "POST", body: JSON.stringify({ id, botId: "chefe", messages: [m] }) }), usuario);
  const turnoAte = async () => (await primeira(q<{ turno_ate: number | null }>`SELECT turno_ate FROM conversas WHERE id = ${id}`))?.turno_ate ?? 0;

  const inicio = Date.now();
  setSystemTime(new Date(inicio));
  const longo = await pedir(doUsuario("u1", "primeira"));
  const primeiroAluguel = await turnoAte();

  // O turno segue vivo, esperando o modelo. Passados 200 s, o vigia tem tempo de renovar o aluguel.
  setSystemTime(new Date(inicio + 200_000));
  await quando(async () => (await turnoAte()) > primeiroAluguel);
  setSystemTime(new Date(inicio + 400_000));
  const seguinte = await pedir(doUsuario("u2", "segunda"));
  const aceita = seguinte.status === 200;
  const corpo = await seguinte.text();

  portao.resolve();
  await longo.text();
  await quando(async () => (await turnoAte()) === 0);
  // O relógio falso data o custo do turno 400 s no futuro; a linha fica para o saldo de outro arquivo se não sair aqui.
  await quando(async () => ((await q<{ n: number }>`SELECT count(*)::int AS n FROM uso_api WHERE conversa = ${id}`)[0]?.n ?? 0) >= (aceita ? 2 : 1));
  await q`DELETE FROM uso_api WHERE conversa = ${id}`;
  const ids = (await mensagensDaConversa(id)).map((m) => m.id);

  expect(ids).toContain("u1");
  if (aceita) expect(ids).toContain("u2");
  else expect([seguinte.status, JSON.parse(corpo)]).toEqual([409, { erro: AINDA_RESPONDENDO }]);
}, 20_000);
