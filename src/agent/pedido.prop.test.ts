import { describe, expect, test } from "bun:test";
import type { UIMessage } from "ai";
import fc from "fast-check";
import type { Ancora } from "../domain/art/pipeline";
import { MAXIMO_COLADAS, MAXIMO_MARCADAS } from "./limitesDoPedido";
import { chegouAoModelo, DadosDaEscolha, escolhaPendente, marcarUsada, notaDaEscolha, reabrirEscolhas } from "./pedido";

const chave = fc.uuid().chain((id) => fc.constantFrom("png", "jpg", "webp").map((ext) => `${id}.${ext}`));

const escolhaValida = fc
  .record({
    marcadas: fc.uniqueArray(fc.uuid(), { maxLength: MAXIMO_MARCADAS }),
    coladas: fc.uniqueArray(chave, { maxLength: MAXIMO_COLADAS }),
  })
  .filter((e) => e.marcadas.length + e.coladas.length > 0);

/** O que o histórico salvo pode trazer numa parte data-referencias: qualquer coisa, inclusive quase certa. */
const dadosQuaisquer = fc.oneof(
  fc.anything(),
  fc.record({ marcadas: fc.anything(), coladas: fc.anything() }, { requiredKeys: [] }),
  fc.tuple(escolhaValida, fc.oneof(fc.constant(true), fc.constant(""), fc.integer())).map(([e, usada]) => ({ ...e, usada })),
  escolhaValida,
);

const texto = (s: string) => ({ type: "text" as const, text: s });

const mensagem = fc.record({
  role: fc.constantFrom("user" as const, "assistant" as const),
  texto: fc.string(),
  dados: fc.option(dadosQuaisquer, { nil: undefined }),
});

const historicoDe = (itens: { role: "user" | "assistant"; texto: string; dados?: unknown }[]): UIMessage[] =>
  itens.map((m, i) => ({
    id: `m${i}`,
    role: m.role,
    parts: [texto(m.texto), ...(m.dados === undefined ? [] : [{ type: "data-referencias" as const, data: m.dados }])],
  })) as UIMessage[];

const semPartesInvalidas = (historico: UIMessage[]): UIMessage[] =>
  historico.map((m) => ({ ...m, parts: m.parts.filter((p) => p.type !== "data-referencias" || DadosDaEscolha.safeParse(p.data).success) }));

describe("escolha do pedido no histórico salvo", () => {
  test("uma parte data-referencias fora do formato conta como nenhuma escolha, sem derrubar a leitura do histórico", () => {
    fc.assert(
      fc.property(fc.array(mensagem, { maxLength: 6 }), (itens) => {
        const historico = historicoDe(itens);

        expect(escolhaPendente(reabrirEscolhas(historico))).toEqual(escolhaPendente(reabrirEscolhas(semPartesInvalidas(historico))));
        for (const p of historico.flatMap((m) => m.parts)) {
          if (p.type === "data-referencias" && !DadosDaEscolha.safeParse(p.data).success) expect(notaDaEscolha(p)).toBeUndefined();
        }
      }),
    );
  });

  // Refazer ou editar uma mensagem corta tudo o que vinha depois dela, e a mensagem editada mantém o id.
  test("a escolha gasta por uma geração volta a valer quando a resposta dessa geração sai do histórico, e só então", () => {
    const conversa = fc.record({
      antes: fc.array(fc.string(), { maxLength: 2 }),
      escolha: escolhaValida,
      perguntas: fc.nat({ max: 2 }),
      depois: fc.nat({ max: 3 }),
    });
    fc.assert(
      fc.property(conversa, fc.nat(), ({ antes, escolha, perguntas, depois }, corteSorteado) => {
        const itens = [
          ...antes.map((s) => ({ role: "user" as const, texto: s })),
          { role: "user" as const, texto: "pedido com imagens", dados: escolha },
          ...Array.from({ length: perguntas }, (_, i) => [
            { role: "assistant" as const, texto: `pergunta ${i}` },
            { role: "user" as const, texto: `resposta ${i}` },
          ]).flat(),
          { role: "assistant" as const, texto: "artes geradas" },
          ...Array.from({ length: depois }, (_, i) => ({ role: i % 2 ? ("assistant" as const) : ("user" as const), texto: `depois ${i}` })),
        ];
        const historico = historicoDe(itens);
        const daEscolha = historico[antes.length]!;
        const resposta = historico[antes.length + 1 + 2 * perguntas]!;

        const gasta = marcarUsada(historico, daEscolha.id, resposta.id);
        const corte = antes.length + 1 + (corteSorteado % (historico.length - antes.length));
        const cortado = gasta.slice(0, corte);

        const pendente = escolhaPendente(reabrirEscolhas(cortado));

        const respostaFicou = cortado.some((m) => m.id === resposta.id);
        expect(pendente).toEqual(respostaFicou ? null : { mensagemId: daEscolha.id, escolha });
      }),
    );
  });
});

describe("uso da escolha numa geração", () => {
  const daBiblioteca = (id: string): Ancora => ({ origem: "biblioteca", id, arquivo: `${id}.png`, leitura: "leitura" });
  const doPedido = (arquivo: string): Ancora => ({ origem: "pedido", arquivo });

  test("a geração gasta a escolha só quando ao menos uma imagem dela chegou ao modelo", () => {
    const caso = escolhaValida.chain((escolha) =>
      fc.record({
        escolha: fc.constant(escolha),
        deFora: fc.array(
          fc.oneof(
            fc.uuid().filter((id) => !escolha.marcadas.includes(id)).map(daBiblioteca),
            chave.filter((c) => !escolha.coladas.includes(c)).map(doPedido),
          ),
          { maxLength: 4 },
        ),
        daEscolha: fc.subarray([...escolha.marcadas.map(daBiblioteca), ...escolha.coladas.map(doPedido)]),
        posicao: fc.nat(),
      }),
    );
    fc.assert(
      fc.property(caso, ({ escolha, deFora, daEscolha, posicao }) => {
        const carregadas = [...deFora];
        for (const a of daEscolha) carregadas.splice(posicao % (carregadas.length + 1), 0, a);

        expect(chegouAoModelo(escolha, carregadas)).toBe(daEscolha.length > 0);
      }),
    );
  });
});
