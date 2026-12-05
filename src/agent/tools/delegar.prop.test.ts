import { afterAll, beforeAll, expect, test } from "bun:test";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import fc from "fast-check";
import { executar } from "..";
import { criarBot, NovoBot } from "../equipe";
import { q } from "../../v2/banco";

type Chunk = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>["stream"] extends ReadableStream<infer C> ? C : never;

const uso = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};

const turno = (chunks: Chunk[], unified: "stop" | "tool-calls") => ({
  stream: simulateReadableStream<Chunk>({ chunks: [...chunks, { type: "finish", finishReason: { unified, raw: undefined }, usage: uso }] }),
});

const texto = (t: string) => turno([{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: t }, { type: "text-end", id: "t" }], "stop");

/** Dois bots criados: os dois têm as tools de post entre as livres, então leem e gravam o post da conversa. */
const criados: string[] = [];
beforeAll(async () => {
  // Criar bot exige uma chave conectada para o modelo dele; os turnos daqui usam modelos falsos e nunca chegam à OpenAI.
  const chave = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "sk-teste-nunca-chega-na-openai";
  try {
    for (const nome of ["Peças", "Vitrine"]) {
      const novo = await NovoBot.parseAsync({ nome, descricao: "Monta peças.", setor: "Marketing", forma: "circulo", cor: "#30A46C", prompt: "Você monta peças.", modelo: "openai:gpt-6-luna" });
      criados.push((await criarBot(novo, "ana@emvidros.com.br")).id);
    }
  } finally {
    if (chave === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = chave;
  }
});
// O banco é de todos os arquivos de teste: um bot que sobra muda a lista da equipe dos outros.
afterAll(async () => {
  for (const id of criados.splice(0)) {
    await q`DELETE FROM versoes_bot WHERE bot_id = ${id}`;
    await q`DELETE FROM bots WHERE id = ${id}`;
  }
});

const delegacao = fc.record({ bot: fc.constantFrom("criado-0", "criado-1", "legenda", "fotos"), trabalhoMs: fc.integer({ min: 0, max: 4 }) });

const chamadaDe = ({ bot }: { bot: string }, i: number) => {
  const pedido = `delegacao-${i}`;
  const criado = bot.startsWith("criado-") ? criados[Number(bot.slice("criado-".length))] : undefined;
  return {
    type: "tool-call" as const,
    toolCallId: `c${i}`,
    toolName: criado ? "delegar_bot" : `delegar_${bot}`,
    input: JSON.stringify(criado ? { botId: criado, pedido } : { pedido }),
  };
};

test("delegações a bots que mexem no post, no mesmo passo do Chefe, nunca trabalham ao mesmo tempo no post da conversa", async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(delegacao, { minLength: 2, maxLength: 4 }), async (plano) => {
      const chefe = new MockLanguageModelV4({ doStream: [turno(plano.map(chamadaDe), "tool-calls"), texto("Pronto.")] });
      const eventos: { pedido: number; marco: "inicio" | "fim" }[] = [];
      const delegado = new MockLanguageModelV4({
        doStream: async ({ prompt }) => {
          const pedido = Number(JSON.stringify(prompt).match(/delegacao-(\d+)/)![1]);
          eventos.push({ pedido, marco: "inicio" });
          await Bun.sleep(plano[pedido]!.trabalhoMs);
          eventos.push({ pedido, marco: "fim" });

          return texto(`feito ${pedido}`);
        },
      });

      const result = await executar("chefe", `fila-${crypto.randomUUID()}`, [{ role: "user", content: "Faça tudo." }], {
        resolverModelo: (bot) => (bot.id === "chefe" ? chefe : delegado),
      });
      await result.consumeStream();

      expect(eventos.filter((e) => e.marco === "fim").map((e) => e.pedido).toSorted()).toEqual(plano.map((_, i) => i));
      let noPost: number | null = null;
      for (const { pedido, marco } of eventos.filter((e) => plano[e.pedido]!.bot.startsWith("criado-"))) {
        expect({ pedido, marco, noPost }).toEqual({ pedido, marco, noPost: marco === "inicio" ? null : pedido });
        noPost = marco === "inicio" ? pedido : null;
      }
    }),
    { numRuns: 20 },
  );
}, 60_000);
