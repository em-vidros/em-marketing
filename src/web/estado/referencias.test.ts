import { expect, test } from "bun:test";
import type { ReferenciaDaApi } from "../api";
import type { Aviso } from "../componentes/menu/conversas";
import { criarPilhaDeDesfazer } from "./desfazer";
import { alternada, criarReferenciasStore, type ApiReferencias } from "./referencias";

const ref = (id: string): ReferenciaDaApi => ({
  id,
  arquivo: `${id}.jpg`,
  leitura: `Leitura ${id}`,
  leituraEditadaPor: null,
  pilares: [],
  criadaPor: "ana@emvidros.com.br",
  criadaEm: "2026-11-26T00:00:00.000Z",
  removidaEm: null,
});

function montar(falhaAoRemover = false) {
  let servidor = [ref("r1"), ref("r2")];
  const avisos: Aviso[] = [];
  const pilha = criarPilhaDeDesfazer();
  const api: ApiReferencias = {
    async enviar() {
      throw new Error("não usado");
    },
    async remover(id) {
      if (falhaAoRemover) throw new Error("Erro 500");
      servidor = servidor.filter((r) => r.id !== id);
    },
    async restaurar(id) {
      const item = ref(id);
      servidor = [item, ...servidor.filter((r) => r.id !== id)];
      return item;
    },
  };
  const store = criarReferenciasStore({
    api,
    pegar: async () => [...servidor],
    avisar: (a) => avisos.push(a),
    pilha,
  });
  return { store, avisos, pilha };
}

test("marcar uma referência de uma conversa vale para o próximo pedido, até 3", () => {
  let lista: readonly ReferenciaDaApi[] = [];
  for (const id of ["r1", "r2", "r3", "r4"]) lista = alternada(lista, ref(id));
  expect(lista.map((r) => r.id)).toEqual(["r1", "r2", "r3"]);
  expect(alternada(lista, ref("r4"))).toBe(lista);
  expect(alternada(lista, ref("r2")).map((r) => r.id)).toEqual(["r1", "r3"]);
});

test("remover referência marcada tira da lista e das marcadas na hora, e desfazer devolve as duas", async () => {
  const { store, avisos, pilha } = montar();
  await store.getState().carregar();
  store.getState().alternarMarcada(ref("r1"));
  store.getState().alternarMarcada(ref("r2"));

  await store.getState().remover(ref("r1"));

  expect(store.getState().carga).toEqual({ estado: "pronto", dados: [ref("r2")] });
  expect(store.getState().marcadas.map((r) => r.id)).toEqual(["r2"]);
  expect(avisos).toEqual([{ tipo: "desfazivel", chave: expect.any(Number), texto: "Referência removida." }]);

  expect(pilha.desfazerUltimo()).not.toBeNull();
  await Promise.resolve();
  await Promise.resolve();
  expect(store.getState().carga).toEqual({ estado: "pronto", dados: [ref("r1"), ref("r2")] });
  expect(store.getState().marcadas.map((r) => r.id)).toEqual(["r2", "r1"]);
  expect(pilha.vazia()).toBe(true);
});

test("quando DELETE falha, a referência volta para a lista e para as marcadas sem empilhar desfazer", async () => {
  const { store, avisos, pilha } = montar(true);
  await store.getState().carregar();
  store.getState().alternarMarcada(ref("r1"));

  await store.getState().remover(ref("r1"));

  expect(store.getState().carga).toEqual({ estado: "pronto", dados: [ref("r1"), ref("r2")] });
  expect(store.getState().marcadas.map((r) => r.id)).toEqual(["r1"]);
  expect(avisos).toEqual([{ tipo: "erro", texto: "Não deu para remover a referência. Erro 500" }]);
  expect(pilha.vazia()).toBe(true);
});
