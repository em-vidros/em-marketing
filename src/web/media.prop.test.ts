import { afterAll, beforeAll, expect, test } from "bun:test";
import fc from "fast-check";
import { inertizarFora } from "./media";

/** O bun test não tem DOM: um nó com só o que inertizarFora lê do DOM de verdade. */
class No {
  parentElement: No | null = null;
  children: No[] = [];
  inert: boolean;
  fechaPainel: boolean;

  constructor(inert = false, fechaPainel = false) {
    this.inert = inert;
    this.fechaPainel = fechaPainel;
  }

  matches(seletor: string) {
    return seletor === "[data-fecha-painel]" && this.fechaPainel;
  }

  pendurar(filho: No) {
    filho.parentElement = this;
    this.children.push(filho);
  }
}

const globais = globalThis as { HTMLElement?: unknown; document?: unknown };
const antes = { HTMLElement: globais.HTMLElement, document: globais.document };

const raro = fc.constantFrom(false, false, false, false, true);

/**
 * Uma página em dados: cada nó diz o índice do pai (0 é o body), se já chega inerte (outro modal
 * aberto) e, quando é filho do body, se é o fundo que fecha o painel. `painel` é o índice do painel.
 */
const pagina = fc
  .array(fc.record({ pai: fc.nat(), inert: raro, fechaPainel: raro }), { minLength: 1, maxLength: 25 })
  .chain((nos) => fc.record({ nos: fc.constant(nos), painel: fc.integer({ min: 1, max: nos.length }) }));

/** Monta html, head e body com a árvore embaixo do body e põe a página no document. */
function montar({ nos: specs, painel }: { nos: { pai: number; inert: boolean; fechaPainel: boolean }[]; painel: number }) {
  const html = new No();
  const body = new No();
  html.pendurar(new No());
  html.pendurar(body);
  globais.document = { body };

  const nos = [body];
  for (const s of specs) {
    const pai = nos[s.pai % nos.length] ?? body;
    const no = new No(s.inert, s.fechaPainel && pai === body);
    pai.pendurar(no);
    nos.push(no);
  }

  return { body, nos, painel: nos[painel] ?? body };
}

/** O nó falso faz o papel do Element que o painel é na página. */
const prenderEm = (painel: No) => inertizarFora(painel as unknown as Element);

const acima = (no: No): No[] => (no.parentElement ? [no.parentElement, ...acima(no.parentElement)] : []);
const contem = (topo: No, no: No) => no === topo || acima(no).includes(topo);

beforeAll(() => {
  globais.HTMLElement = No;
});

afterAll(() => {
  globais.HTMLElement = antes.HTMLElement;
  globais.document = antes.document;
});

test("com o painel aberto, tudo fora dele fica inerte, menos o fundo que fecha; ele e o que tem dentro não mudam", () => {
  fc.assert(
    fc.property(pagina, (dados) => {
      const { body, nos, painel } = montar(dados);
      const inertAntes = new Map(nos.map((n) => [n, n.inert]));
      const fundos = body.children.filter((n) => n.fechaPainel && !contem(n, painel));

      prenderEm(painel);

      for (const no of nos) {
        const intocado = contem(no, painel) || contem(painel, no) || fundos.some((f) => contem(f, no));
        if (intocado) expect(no.inert).toBe(inertAntes.get(no) ?? false);
        else expect([no, ...acima(no)].some((n) => n.inert)).toBe(true);
      }
    }),
  );
});

test("fechar o painel devolve cada nó ao inert que ele tinha, inclusive o que já estava inerte antes", () => {
  fc.assert(
    fc.property(pagina, (dados) => {
      const { nos, painel } = montar(dados);
      const inertAntes = nos.map((n) => n.inert);

      prenderEm(painel)();

      expect(nos.map((n) => n.inert)).toEqual(inertAntes);
    }),
  );
});
