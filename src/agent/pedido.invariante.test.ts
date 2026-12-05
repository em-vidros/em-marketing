import { expect, test } from "bun:test";
import type { UIMessage } from "ai";
import fc from "fast-check";
import { escolhaPendente, marcarUsada, reabrirEscolhas } from "./pedido";

/**
 * A escolha de referências de um pedido vale para uma geração só, e volta a valer quando a resposta que a usou
 * sai do histórico (editar ou refazer). Sobre qualquer histórico: marcar a escolha pendente como usada pela
 * resposta nova deixa nenhuma pendente; cortar essa resposta e reabrir devolve a mesma escolha.
 */

const mensagem = fc.oneof(
  fc.record({ papel: fc.constant("assistant" as const) }),
  fc.record({ papel: fc.constant("user" as const), coladas: fc.nat(2), marcadas: fc.nat(2) }),
);

function historico(itens: ({ papel: "assistant" } | { papel: "user"; coladas: number; marcadas: number })[]): UIMessage[] {
  return itens.map((m, i): UIMessage => {
    if (m.papel === "assistant") return { id: `a${i}`, role: "assistant", parts: [{ type: "text", text: "Ok." }] };
    const data = { marcadas: Array.from({ length: m.marcadas }, () => crypto.randomUUID()), coladas: Array.from({ length: m.coladas }, () => `${crypto.randomUUID()}.png`) };
    return { id: `u${i}`, role: "user", parts: [{ type: "text", text: "Pedido." }, { type: "data-referencias", data }] };
  });
}

test("a escolha pendente é gasta por uma geração e volta quando a resposta que a gastou sai do histórico", () => {
  fc.assert(
    fc.property(fc.array(mensagem, { maxLength: 8 }), (itens) => {
      const h = historico(itens);
      const pendente = escolhaPendente(h);
      if (!pendente) return;

      const resposta: UIMessage = { id: "resposta", role: "assistant", parts: [{ type: "text", text: "Gerei." }] };
      const usada = marcarUsada([...h, resposta], pendente.mensagemId, resposta.id);
      expect(escolhaPendente(reabrirEscolhas(usada))).toBeNull();

      const semResposta = reabrirEscolhas(usada.slice(0, -1));
      expect(escolhaPendente(semResposta)).toEqual(pendente);
    }),
    { numRuns: 500, seed: 395 },
  );
});
