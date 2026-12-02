import { expect, setSystemTime, test } from "bun:test";
import fc from "fast-check";
import { dataCurta, dataEHora, dia, hora } from "./peca";

const FORMATOS = { dataEHora, dataCurta, hora, dia };

const NOMES = ["dataEHora", "dataCurta", "hora", "dia"] as const;

const COM_DIA = ["dataEHora", "dataCurta", "dia"] as const;

/** O que o banco ou o modelo manda como data: um Date qualquer, inclusive inválido, ou um epoch qualquer. */
const dataQualquer = fc.oneof(fc.date({ noInvalidDate: false }), fc.double(), fc.integer());

test("toda data, até a torta, vira texto em vez de derrubar a tela", () => {
  fc.assert(
    fc.property(dataQualquer, fc.constantFrom(...NOMES), (data, nome) => {
      const invalida = Number.isNaN(new Date(data).getTime());

      expect(FORMATOS[nome].format(data) === "Data inválida").toBe(invalida);
    }),
  );
});

/** São Paulo está em -03:00 o ano todo desde 2019, então o ano local sai da soma direta do fuso. */
const anoEmSaoPaulo = (d: Date) => new Date(d.getTime() - 3 * 3_600_000).getUTCFullYear();

test("a data mostra o ano só quando ele não é o atual, em São Paulo", () => {
  setSystemTime(new Date("2026-11-30T15:00:00Z"));
  try {
    fc.assert(
      fc.property(
        fc.date({ min: new Date("2020-01-01T03:00:00Z"), max: new Date("2035-12-31T23:59:59Z"), noInvalidDate: true }),
        fc.constantFrom(...COM_DIA),
        (data, nome) => {
          const ano = anoEmSaoPaulo(data);

          expect(FORMATOS[nome].format(data).match(/\b\d{4}\b/)?.[0] ?? null).toBe(ano === 2026 ? null : String(ano));
        },
      ),
    );
  } finally {
    setSystemTime();
  }
});
