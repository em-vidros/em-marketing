import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { MAXIMO_DE_ROTULOS, PALAVRAS_POR_ROTULO, rotulosDoPedido } from "./conceito";

const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");
const palavrasDe = (s: string) => semAcento(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

const PALAVRAS = ["vidro", "temperado", "laminado", "espessura", "8mm", "box", "guarda-corpo", "pronta", "entrega", "Imperatriz", "São", "Luís", "água", "não", "corta"];
const palavra = fc.constantFrom(...PALAVRAS);
const fonte = fc.array(palavra, { minLength: 1, maxLength: 20 }).map((p) => p.join(" "));
/** Um trecho da fonte em outra caixa, sem acento ou com pontuação em volta, ou um texto que talvez nem esteja nela. */
const rotuloDa = (texto: string) =>
  fc.oneof(
    fc
      .tuple(fc.nat(), fc.integer({ min: 1, max: 5 }), fc.constantFrom((s: string) => s.toUpperCase(), semAcento, (s: string) => `${s}.`, (s: string) => s))
      .map(([inicio, tamanho, forma]) => {
        const p = texto.split(" ");
        const de = inicio % p.length;
        return forma(p.slice(de, de + tamanho).join(" "));
      }),
    fc.array(palavra, { minLength: 1, maxLength: 4 }).map((p) => p.join(" ")),
    fc.string(),
  );

describe("rotulosDoPedido", () => {
  test("todo rótulo que fica está no texto de origem, sem contar acento e maiúscula, com no máximo 3 rótulos de até 3 palavras", () => {
    fc.assert(
      fc.property(
        fonte.chain((texto) => fc.tuple(fc.constant(texto), fc.array(rotuloDa(texto), { maxLength: 6 }))),
        ([texto, rotulos]) => {
          const ficam = rotulosDoPedido(rotulos, { fonte: texto, lugares: [], textoDaArte: "" });
          const naFonte = ` ${palavrasDe(texto).join(" ")} `;

          expect(ficam.length).toBeLessThanOrEqual(MAXIMO_DE_ROTULOS);
          for (const r of ficam) {
            expect(rotulos.map((x) => x.trim())).toContain(r);
            expect(palavrasDe(r).length).toBeLessThanOrEqual(PALAVRAS_POR_ROTULO);
            expect(naFonte).toContain(` ${palavrasDe(r).join(" ")} `);
          }
        },
      ),
    );
  });

  test("um fato copiado do pedido fica mesmo sem acento ou em caixa alta; um número inventado sai", () => {
    const fonte = "Box temperado com pronta entrega em São Luís";
    expect(rotulosDoPedido(["PRONTA ENTREGA", "sao luis", "5x mais forte"], { fonte, lugares: [], textoDaArte: "" })).toEqual(["PRONTA ENTREGA", "sao luis"]);
  });

  test("o rótulo que só repete o texto da arte sai, e o nome de um lugar real achado na pesquisa entra se não tiver número", () => {
    const o = {
      fonte: "12 anos do Grupo EM Vidros, agradecendo a clientes e parceiros",
      lugares: ["Beira-Rio de Imperatriz", "Ponte de 1970"],
      textoDaArte: "12 anos de EM Vidros\nAgradecemos a clientes, colaboradores e parceiros.",
    };
    expect(rotulosDoPedido(["12 anos", "Clientes", "Beira-Rio", "Ponte de 1970", "Grupo"], o)).toEqual(["Beira-Rio", "Grupo"]);
  });
});
