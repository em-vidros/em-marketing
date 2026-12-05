import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { APICallError, isToolUIPart, LoadAPIKeyError, RetryError, simulateReadableStream, type UIMessage } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import fc from "fast-check";
import { abrirConversaDoUsuario, mensagensDaConversa } from "../agent/conversas";
import { criarPost, gravarPost, transicionar, type EtapaPost, type Evento } from "../agent/post";
import { primeira } from "../db";
import { q } from "../v2/banco";
import { rotaDeChat } from "./chat";

type Chunk = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>["stream"] extends ReadableStream<infer C> ? C : never;

const uso = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};

const turnoDoModelo = (chunks: Chunk[], unified: "stop" | "tool-calls") => ({
  stream: simulateReadableStream<Chunk>({ chunks: [...chunks, { type: "finish", finishReason: { unified, raw: undefined }, usage: uso }] }),
});

const responde = (texto: string) =>
  turnoDoModelo([{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: texto }, { type: "text-end", id: "t" }], "stop");

const usuario = { id: "usuario-do-chat-prop", email: "ana@emvidros.com.br", nome: "Ana", admin: false };

/** POST /api/chat como o useChat manda, e os chunks do stream de resposta. */
async function postar(rota: ReturnType<typeof rotaDeChat>, conversaId: string, ultima: UIMessage) {
  const res = await rota(new Request("http://localhost/api/chat", { method: "POST", body: JSON.stringify({ id: conversaId, botId: "chefe", messages: [ultima] }) }), usuario);
  return (await res.text())
    .split("\n")
    .filter((l) => l.startsWith("data: ") && l !== "data: [DONE]")
    .map((l) => JSON.parse(l.slice(6)) as { type: string; errorText?: string });
}

// Cada rodada é um turno inteiro pela rota, com o banco na memória; com a máquina ocupada passa de 300 ms.
const PRAZO = 60_000;

// O streamText loga no console cada erro que as propriedades provocam de propósito.
const log = spyOn(console, "error");
beforeAll(() => void log.mockImplementation(() => {}));
afterAll(() => log.mockRestore());

const pergunta: UIMessage = { id: "u1", role: "user", parts: [{ type: "text", text: "Oi" }] };

describe("erro do provedor", () => {
  /** Marca o texto que veio do provedor: ele não pode chegar a quem usa o chat. */
  const ORIGINAL = "texto-do-provedor";
  const doProvedor = fc.string().map((s) => `${ORIGINAL} ${s}`);

  const erroDaApi = fc
    .record({ message: doProvedor, statusCode: fc.option(fc.integer({ min: 100, max: 599 }), { nil: undefined }), responseBody: fc.option(doProvedor, { nil: undefined }) })
    .map((e) => new APICallError({ ...e, url: "https://api.openai.com/v1/responses", requestBodyValues: {}, isRetryable: false }));

  const erroQualquer = fc.oneof(
    erroDaApi,
    fc.array(erroDaApi, { minLength: 1, maxLength: 3 }).map((errors) => new RetryError({ message: `${ORIGINAL} retry`, reason: "maxRetriesExceeded", errors })),
    doProvedor.map((message) => new LoadAPIKeyError({ message })),
    doProvedor.map((message) => new Error(message)),
    doProvedor,
  );

  test("qualquer erro do modelo chega ao chat como uma explicação nossa, sem o texto do provedor", async () => {
    await fc.assert(
      fc.asyncProperty(erroQualquer, async (erro) => {
        const modelo = new MockLanguageModelV4({
          doStream: async () => {
            throw erro;
          },
        });

        const chunks = await postar(rotaDeChat({ resolverModelo: () => modelo }), `erro-${crypto.randomUUID()}`, pergunta);

        const texto = chunks.find((c) => c.type === "error")?.errorText;
        expect(texto).toBeString();
        expect(texto).not.toContain(ORIGINAL);
      }),
      { numRuns: 15 },
    );
  }, PRAZO);
});

describe("aprovação de tool", () => {
  const PRONTO_PARA_AGENDAR: Evento[] = [
    { tipo: "headline", headline: { headline: "O temperado quebra em grãos.", apoio: "" } },
    { tipo: "artes", artes: [{ variant: 1, ancora: null, path: "v1.jpg", problemas: [] }] },
    { tipo: "escolha", variante: 1 },
    { tipo: "legenda", legenda: "Legenda." },
  ];

  async function conversaComPost(): Promise<string> {
    const id = `aprovacao-${crypto.randomUUID()}`;
    await abrirConversaDoUsuario(usuario.id, id, "chefe", "Post de teste");
    const post = PRONTO_PARA_AGENDAR.reduce<EtapaPost>((p, e) => {
      const r = transicionar(p, e);
      if (!r.ok) throw new Error(r.motivo);
      return r.post;
    }, await criarPost(id, { pilar: "AUTORIDADE", tema: "temperado", precisaFotoReal: false }, "feed"));
    await gravarPost(post);

    return id;
  }

  /** O Chefe pede, num passo só, um agendamento por item; depois só responde. */
  const chefeQueAgenda = (quantos: number) => () => {
    let chamadas = 0;
    const agendar = (i: number) => ({
      type: "tool-call" as const,
      toolCallId: `agendar-${i}`,
      toolName: "agendar_publicacao",
      input: JSON.stringify({ publish_at: `2099-10-${10 + i}T18:00:00-03:00`, media_type: "IMAGE" }),
    });
    return new MockLanguageModelV4({
      doStream: async () => (chamadas++ === 0 ? turnoDoModelo(Array.from({ length: quantos }, (_, i) => agendar(i)), "tool-calls") : responde("Feito.")),
    });
  };

  /** A última mensagem do assistente com cada pedido de aprovação respondido como o card manda. */
  async function responder(conversaId: string, decisoes: boolean[]): Promise<UIMessage> {
    const m = (await mensagensDaConversa(conversaId)).findLast((x) => x.role === "assistant")!;
    let i = 0;
    const parts = m.parts.map((p) =>
      isToolUIPart(p) && p.state === "approval-requested" ? { ...p, state: "approval-responded", approval: { ...p.approval, approved: decisoes[i++]! } } : p,
    );

    return { ...m, parts: parts as UIMessage["parts"] };
  }

  const toolsSalvas = async (conversaId: string) =>
    (await mensagensDaConversa(conversaId)).flatMap((m) => m.parts.filter(isToolUIPart)).map((p) => ({ id: p.toolCallId, state: p.state, saida: "output" in p ? p.output : undefined }));

  const agendados = async (conversaId: string) =>
    (await primeira(q<{ n: number }>`SELECT count(*)::int AS n FROM queue q JOIN conversas c ON c.post_id = q.post_id WHERE c.id = ${conversaId}`))!.n;

  const decisoes = fc.array(fc.boolean(), { minLength: 1, maxLength: 3 });

  test("aprovações que o servidor recusa ficam salvas como não executadas, quantas forem e com qualquer mistura de aprovar e negar", async () => {
    await fc.assert(
      fc.asyncProperty(decisoes, async (respostas) => {
        const id = await conversaComPost();
        const modelo = chefeQueAgenda(respostas.length);
        await postar(rotaDeChat({ resolverModelo: modelo, segredoAprovacao: "segredo-de-ontem" }), id, pergunta);

        await postar(rotaDeChat({ resolverModelo: modelo, segredoAprovacao: "segredo-de-hoje" }), id, await responder(id, respostas));

        const salvas = (await mensagensDaConversa(id)).flatMap((m) => m.parts.filter(isToolUIPart));
        expect(await agendados(id)).toBe(0);
        expect(salvas.filter((p) => p.state === "approval-responded" && p.approval.approved)).toEqual([]);
      }),
      { numRuns: 5 },
    );
  }, PRAZO);

  test("mandar de novo a mesma resposta às aprovações não executa nenhuma tool outra vez", async () => {
    await fc.assert(
      fc.asyncProperty(decisoes, fc.integer({ min: 1, max: 2 }), async (respostas, reenvios) => {
        const id = await conversaComPost();
        const rota = rotaDeChat({ resolverModelo: chefeQueAgenda(respostas.length), segredoAprovacao: "segredo" });
        await postar(rota, id, pergunta);
        const resposta = await responder(id, respostas);

        await postar(rota, id, resposta);
        const depoisDaPrimeira = { tools: await toolsSalvas(id), agendados: await agendados(id) };

        for (let i = 0; i < reenvios; i++) await postar(rota, id, resposta);

        expect({ tools: await toolsSalvas(id), agendados: await agendados(id) }).toEqual(depoisDaPrimeira);
      }),
      { numRuns: 5 },
    );
  }, PRAZO);
});
