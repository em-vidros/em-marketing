import { expect, test } from "bun:test";
import fc from "fast-check";
import { BOTS, type BotFixo } from "./bots";
import { estadoDe, estadosDaEquipe } from "./equipe";
import type { Mensagem, Parte, ResumoTarefa } from "./tipos";

const NOMES = (id: string) => ({ nome: BOTS[id as BotFixo]?.nome ?? id });

const especialista = fc.constantFrom("post", "legenda", "agenda", "fotos", "reels");

const tarefa = fc.record({
  id: fc.uuid(),
  conversaId: fc.constantFrom("c1", "c2"),
  botId: especialista,
  pedido: fc.constant("Gere as artes."),
  status: fc.constantFrom("na_fila", "trabalhando", "concluida", "falhou"),
  resumo: fc.constant(null),
  erro: fc.constant(null),
  criadaEm: fc.nat(),
  atualizadaEm: fc.nat(),
}) as fc.Arbitrary<ResumoTarefa>;

const saidaDaDelegacao = fc.oneof(
  fc.constant({ tarefaId: "t1", status: "na_fila" }),
  fc.constant({ tarefaId: "t1", status: "trabalhando", mensagem: null }),
  fc.constant({ tarefaId: "t1", status: "concluida", resumo: "Pronto." }),
  fc.constant({ tarefaId: "t1", status: "falhou", erro: "Sem crédito." }),
);

const delegacao = fc.oneof(
  fc.record({ especialista, state: fc.constantFrom("input-streaming", "input-available") }).map(({ especialista, state }) => ({
    type: `tool-delegar_${especialista}`,
    toolCallId: "d1",
    state,
    input: { pedido: "Gere as 3 artes." },
  })),
  fc.record({ especialista, output: saidaDaDelegacao, preliminary: fc.boolean() }).map(({ especialista, output, preliminary }) => ({
    type: `tool-delegar_${especialista}`,
    toolCallId: "d1",
    state: "output-available",
    preliminary,
    input: { pedido: "Gere as 3 artes." },
    output,
  })),
);

const aprovacao = fc
  .record({
    type: fc.constantFrom("tool-agendar_publicacao", "tool-publicar_agora"),
    state: fc.constantFrom("input-streaming", "approval-requested", "approval-responded", "output-denied"),
    approved: fc.boolean(),
  })
  .map(({ type, state, approved }) => ({ type, toolCallId: "a1", state, input: { media_type: "IMAGE" }, approval: { id: "ap1", approved } }));

const texto = fc.constant({ type: "text", text: "Vou pedir ao Post.", state: "done" });

const parte = fc.oneof(delegacao, aprovacao, texto) as fc.Arbitrary<Parte>;

const doUsuario: Mensagem = { id: "u1", role: "user", parts: [{ type: "text", text: "Faz um post do box." }] };

/** A conversa termina numa resposta do Chefe ou, logo depois do envio, na mensagem do usuário. */
const conversa = fc.oneof(
  fc.array(parte, { maxLength: 6 }).map((parts): Mensagem[] => [doUsuario, { id: "m1", role: "assistant", parts }]),
  fc.constant<Mensagem[]>([doUsuario]),
);

const pedeAprovacao = (mensagens: Mensagem[]) => {
  const ultima = mensagens.at(-1);
  return ultima?.role === "assistant" && ultima.parts.some((p) => p.type.startsWith("tool-") && "state" in p && p.state === "approval-requested");
};

/** O ponto âmbar do Chefe sai do tipo "esperando" e quer dizer só "esperando você": uma aprovação aberta na resposta corrente. */
test("o Chefe só fica esperando você quando a resposta corrente tem uma aprovação aberta", () => {
  fc.assert(
    fc.property(fc.array(tarefa, { maxLength: 4 }), conversa, fc.boolean(), (atividade, mensagens, respondendo) => {
      const chefe = estadoDe(estadosDaEquipe(atividade, mensagens, respondendo, NOMES), "chefe");

      expect(chefe.tipo === "esperando").toBe(pedeAprovacao(mensagens));
    }),
  );
});
