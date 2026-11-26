import { expect, test } from "bun:test";
import type { Conversa } from "../../tipos";
import { criarPilhaDeDesfazer } from "../../estado/desfazer";
import { type ApiConversas, type Aviso, criarConversas } from "./conversas";

const conversa = (id: string, atualizadaEm: string): Conversa => ({
  id,
  botId: "chefe",
  titulo: `Conversa ${id}`,
  postId: null,
  criadaEm: atualizadaEm,
  atualizadaEm,
  arquivadaEm: null,
});

/** Um servidor de mentira com a mesma regra do real: apagar tira a linha e devolve o que saiu; restaurar põe de volta. */
function servidor(falhaAo?: keyof ApiConversas) {
  const linhas = new Map([conversa("a", "2026-10-13 10:00:00"), conversa("b", "2026-10-13 09:00:00")].map((c) => [c.id, { c, apagada: false }]));
  const excluida = (c: Conversa) => ({ conversa: { ...c, mensagens: "[]" }, tarefas: [] });
  const chamadas: string[] = [];
  const api: ApiConversas = {
    async listar(arquivadas) {
      return [...linhas.values()].filter((l) => !l.apagada && (l.c.arquivadaEm !== null) === arquivadas).map((l) => l.c);
    },
    async mudar(id, m) {
      chamadas.push(`mudar ${id}`);
      if (falhaAo === "mudar") throw new Error("500");
      const l = linhas.get(id)!;
      l.c = { ...l.c, ...(m.titulo ? { titulo: m.titulo } : {}), ...(m.arquivada !== undefined ? { arquivadaEm: m.arquivada ? 1 : null } : {}) };
      return l.c;
    },
    async apagar(id) {
      chamadas.push(`apagar ${id}`);
      if (falhaAo === "apagar") throw new Error("500");
      linhas.get(id)!.apagada = true;
      return excluida(linhas.get(id)!.c);
    },
    async restaurar({ conversa: { id } }) {
      chamadas.push(`restaurar ${id}`);
      linhas.get(id)!.apagada = false;
      return linhas.get(id)!.c;
    },
  };
  return { api, chamadas };
}

const ids = (l: readonly Conversa[]) => l.map((c) => c.id);

test("excluir e depois Desfazer restaura a conversa no servidor e no lugar dela na lista", async () => {
  const { api, chamadas } = servidor();
  const avisos: Aviso[] = [];
  const pilha = criarPilhaDeDesfazer();
  const s = criarConversas(api, (a) => avisos.push(a), pilha);
  await s.carregar();

  await s.excluir("a");
  expect(ids(s.ler().ativas)).toEqual(["b"]);
  const aviso = avisos.find((a) => a.tipo === "desfazivel");
  expect(aviso?.tipo === "desfazivel" && aviso.texto).toBe("Conversa excluída:");

  if (aviso?.tipo === "desfazivel") void pilha.consumir(aviso.chave);
  await Bun.sleep(0);
  expect(chamadas).toEqual(["apagar a", "restaurar a"]);
  expect(ids(s.ler().ativas)).toEqual(["a", "b"]);
  expect(ids(await api.listar(false))).toEqual(["a", "b"]);
  // O ⌘Z depois do toast não desfaz a mesma coisa de novo.
  expect(pilha.desfazerUltimo()).toBeNull();
});

test("⌘Z desfaz o último arquivamento", async () => {
  const { api } = servidor();
  const pilha = criarPilhaDeDesfazer();
  const s = criarConversas(api, () => {}, pilha);
  await s.carregar();
  await s.arquivar("b", true);
  expect(ids(s.ler().arquivadas)).toEqual(["b"]);
  expect(pilha.desfazerUltimo()).not.toBeNull();
  await Bun.sleep(0);
  expect(ids(s.ler().ativas)).toEqual(["a", "b"]);
  expect(ids(await api.listar(true))).toEqual([]);
});

test("falha do servidor devolve a conversa à lista e avisa, sem deixar desfazer pendurado", async () => {
  const { api } = servidor("apagar");
  const avisos: Aviso[] = [];
  const pilha = criarPilhaDeDesfazer();
  const s = criarConversas(api, (a) => avisos.push(a), pilha);
  await s.carregar();
  await s.excluir("a");
  expect(ids(s.ler().ativas)).toEqual(["a", "b"]);
  expect(avisos.map((a) => a.tipo)).toEqual(["erro"]);
  expect(pilha.desfazerUltimo()).toBeNull();
});

test("⌘Z segue a ordem do app inteiro: desfaz a config do bot por cima e depois a conversa", async () => {
  const { api } = servidor();
  const pilha = criarPilhaDeDesfazer();
  const s = criarConversas(api, () => {}, pilha);
  await s.carregar();
  await s.arquivar("b", true);
  const desfeito: string[] = [];
  pilha.empilhar(() => void desfeito.push("restauração do bot"));

  pilha.desfazerUltimo();
  await Bun.sleep(0);
  expect(desfeito).toEqual(["restauração do bot"]);
  expect(ids(s.ler().arquivadas)).toEqual(["b"]);

  pilha.desfazerUltimo();
  await Bun.sleep(0);
  expect(ids(s.ler().ativas)).toEqual(["a", "b"]);
  expect(pilha.vazia()).toBe(true);
});

test("a conversa nova aparece na hora e uma releitura antes de o servidor gravar não a tira da lista", async () => {
  const { api } = servidor();
  const s = criarConversas(api, () => {}, criarPilhaDeDesfazer());
  await s.carregar();
  s.antecipar("nova", "chefe", "Post para o Dia do Vidraceiro");
  expect(ids(s.ler().ativas)[0]).toBe("nova");
  expect(s.achar("nova")?.titulo).toBe("Post para o Dia do Vidraceiro");
  await s.carregar();
  expect(ids(s.ler().ativas)).toEqual(["nova", "a", "b"]);
});
