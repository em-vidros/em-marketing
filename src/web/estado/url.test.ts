import { expect, test } from "bun:test";
import { ABAS_ATIVIDADE, abaAtividadeParser, filtrosBiblioteca, PASTAS_BIBLIOTECA } from "./url";

test("parsers da URL aceitam literais válidos e descartam entradas inválidas", () => {
  expect(PASTAS_BIBLIOTECA.map((p) => filtrosBiblioteca.pasta.parse(p))).toEqual(["todas", "selecionadas", "descartadas"]);
  expect(filtrosBiblioteca.pasta.parse("desconhecida")).toBeNull();
  expect(filtrosBiblioteca.pasta.parseServerSide("desconhecida")).toBe("todas");

  expect(filtrosBiblioteca.pilar.parse("PROVA")).toBe("PROVA");
  expect(filtrosBiblioteca.pilar.parse("OUTRO")).toBeNull();

  expect(filtrosBiblioteca.status.parse("published")).toBe("published");
  expect(filtrosBiblioteca.status.parse("invalido")).toBeNull();

  expect(filtrosBiblioteca.busca.parse("espelho")).toBe("espelho");

  expect(ABAS_ATIVIDADE.map((a) => abaAtividadeParser.parse(a))).toEqual(["agora", "agendado", "historico"]);
  expect(abaAtividadeParser.parse("invalida")).toBeNull();
  expect(abaAtividadeParser.parseServerSide("invalida")).toBe("agora");
});
