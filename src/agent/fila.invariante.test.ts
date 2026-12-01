import { afterAll, afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { rmSync } from "node:fs";
import fc from "fast-check";
import sharp from "sharp";
import { estudioDeTeste } from "../../test/estudio";
import { primeira, type Fonte, type TipoMidia } from "../db";
import { tickDaFila } from "../domain/scheduler";
import { apagarArte, restaurarArte } from "../v2/artes";
import { q } from "../v2/banco";
import { camadasIniciais, FORMATOS } from "../v2/camadas";
import { removerPecaPronta, restaurarPecaPronta } from "../v2/pecas-prontas";
import { artes, pecasProntas, type Arte } from "../v2/schema";
import { agendar, cancelar, restaurar } from "./fila";

/**
 * Invariantes da fila de publicação, contra o PGlite de verdade e com operações concorrentes:
 * 1. cada fonte tem no máximo uma linha ativa (pending ou publishing) ou uma publicação por mídia;
 * 2. toda linha ativa aponta para uma fonte viva (a arte existe, a peça pronta não foi removida);
 * 3. toda linha que o tick pegou termina, mesmo se o processo que a pegou morreu no meio.
 */

const estudio = estudioDeTeste();
const AMANHA = Math.floor((Date.now() + 86_400_000) / 60_000) * 60_000;
const jpegsDaFila: string[] = [];

afterAll(async () => {
  const linhas = await q<{ jpeg_path: string }>`SELECT jpeg_path FROM queue WHERE jpeg_path LIKE 'data/fila/%'`;
  for (const caminho of [...jpegsDaFila, ...linhas.map((l) => l.jpeg_path)]) rmSync(caminho, { force: true });
});

const cena = async () =>
  estudio.arquivos.salvar(
    new Uint8Array(await sharp({ create: { width: FORMATOS.feed.largura, height: FORMATOS.feed.altura, channels: 3, background: "#E4E1D8" } }).jpeg().toBuffer()),
    "jpg",
  );

async function arteDeFeed(): Promise<string> {
  const plano = { cena: "", titulo: "Vidro na medida", apoio: null, display: false, fundoEscuro: false };
  const [arte] = await estudio.banco
    .insert(artes)
    .values({ pedido: "Uma arte sobre vidro", formato: "feed", cena: await cena(), promptDaCena: "", referencias: [], camadas: camadasIniciais("feed", plano), criadaPor: "u-fila" })
    .returning();
  return arte!.id;
}

async function pecaDeFeed(): Promise<string> {
  const arquivo = `data/fila/peca-${crypto.randomUUID()}.jpg`;
  await Bun.write(arquivo, await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#2F646A" } }).jpeg().toBuffer());
  jpegsDaFila.push(arquivo);
  const [peca] = await estudio.banco
    .insert(pecasProntas)
    .values({ arquivo, formato: "feed", texto: "Café", tema: "café com vidraceiros", pilar: "GENTE", legenda: "Venha.", criadaPor: "u-fila" })
    .returning();
  return peca!.id;
}

const filaId = async (pedido: Parameters<typeof agendar>[1]) => {
  const r = await agendar(estudio, pedido);
  if (!r.ok) throw new Error(r.motivo);
  return r.filaId;
};

const colunas = (f: Fonte) => (f.tipo === "arte" ? { arte: f.arteId, peca: null } : f.tipo === "peca" ? { arte: null, peca: f.pecaId } : { arte: null, peca: null });

/** Linhas ativas e publicações desta fonte nesta mídia. O invariante 1 pede no máximo uma. */
async function ocupacoes(fonte: Fonte, midia: TipoMidia): Promise<number> {
  const { arte, peca } = colunas(fonte);
  const r = await primeira(q<{ n: number }>`SELECT (
      (SELECT count(*) FROM queue WHERE arte_id IS NOT DISTINCT FROM ${arte}::text AND peca_id IS NOT DISTINCT FROM ${peca}::text
        AND media_type = ${midia} AND status IN ('pending', 'publishing'))
      + (SELECT count(*) FROM publicacoes WHERE arte_id IS NOT DISTINCT FROM ${arte}::text AND peca_id IS NOT DISTINCT FROM ${peca}::text AND media_type = ${midia})
    )::int AS n`);
  return r!.n;
}

/** Linhas ativas que apontam para uma arte apagada ou uma peça removida. O invariante 2 pede zero. */
const ativasSemFonte = async (ids: string[]) =>
  (
    await q<{ id: number }>`SELECT q.id FROM queue q
      WHERE q.status IN ('pending', 'publishing') AND (q.arte_id = ANY(${ids}::text[]) OR q.peca_id = ANY(${ids}::text[]))
        AND NOT EXISTS (SELECT 1 FROM artes a WHERE a.id::text = q.arte_id)
        AND NOT EXISTS (SELECT 1 FROM pecas_prontas p WHERE p.id::text = q.peca_id AND p.removida_em IS NULL)`
  ).map((r) => r.id);

describe("toda linha ativa da fila aponta para uma fonte viva", () => {
  test("restaurar um agendamento cancelado de uma arte que foi apagada depois é recusado", async () => {
    const arteId = await arteDeFeed();
    const id = await filaId({ fonte: { tipo: "arte", arteId }, midia: "IMAGE", publicaEm: AMANHA });
    expect(await cancelar(id)).toEqual({ ok: true });
    expect(await apagarArte(estudio.banco, arteId)).toMatchObject({ arte: { id: arteId } });

    expect(await restaurar(id)).toMatchObject({ ok: false, status: 409 });
    expect(await ativasSemFonte([arteId])).toEqual([]);
  });

  test("restaurar um agendamento cancelado de uma peça pronta removida depois é recusado", async () => {
    const pecaId = await pecaDeFeed();
    const id = await filaId({ fonte: { tipo: "peca", pecaId }, midia: "IMAGE", publicaEm: AMANHA });
    expect(await cancelar(id)).toEqual({ ok: true });
    expect(await removerPecaPronta(pecaId)).toBe("removida");

    expect(await restaurar(id)).toMatchObject({ ok: false, status: 409 });
    expect(await ativasSemFonte([pecaId])).toEqual([]);
  });

  test("agendar e remover a mesma peça pronta ao mesmo tempo não deixa a peça removida agendada", async () => {
    const pecaId = await pecaDeFeed();
    const [agendada, removida] = await Promise.all([agendar(estudio, { fonte: { tipo: "peca", pecaId }, midia: "IMAGE", publicaEm: AMANHA }), removerPecaPronta(pecaId)]);

    expect(await ativasSemFonte([pecaId])).toEqual([]);
    expect([agendada.ok, removida === "removida"]).not.toEqual([true, true]);
  });

  test("agendar e apagar a mesma arte ao mesmo tempo não deixa a arte apagada agendada", async () => {
    const arteId = await arteDeFeed();
    const [agendada, apagada] = await Promise.all([agendar(estudio, { fonte: { tipo: "arte", arteId }, midia: "IMAGE", publicaEm: AMANHA }), apagarArte(estudio.banco, arteId)]);

    expect(await ativasSemFonte([arteId])).toEqual([]);
    expect([agendada.ok, apagada !== null && "arte" in apagada]).not.toEqual([true, true]);
  });
});

describe("cada fonte tem no máximo um agendamento ativo ou uma publicação por mídia", () => {
  test("restaurar ao mesmo tempo dois agendamentos cancelados da mesma peça deixa um só ativo", async () => {
    const pecaId = await pecaDeFeed();
    const fonte: Fonte = { tipo: "peca", pecaId };
    const a = await filaId({ fonte, midia: "IMAGE", publicaEm: AMANHA });
    await cancelar(a);
    const b = await filaId({ fonte, midia: "IMAGE", publicaEm: AMANHA + 60_000 });
    await cancelar(b);

    const r = await Promise.all([restaurar(a), restaurar(b)]);

    expect(await ocupacoes(fonte, "IMAGE")).toBe(1);
    expect(r.filter((x) => x.ok)).toHaveLength(1);
  });

  /**
   * O modelo: uma arte e uma peça pronta, e lotes de operações da tela rodando ao mesmo tempo. Depois de cada lote,
   * os invariantes 1 e 2 valem. A ordem dentro do lote sai do PGlite, que atende as consultas na ordem em que chegam.
   */
  test("lotes aleatórios de agendar, cancelar, restaurar, apagar e remover ao mesmo tempo mantêm os dois invariantes", async () => {
    type Op = { tipo: "agendar"; alvo: "arte" | "peca" } | { tipo: "cancelar" | "restaurar"; linha: number } | { tipo: "tirar" | "devolver"; alvo: "arte" | "peca" };
    const op = fc.oneof(
      fc.record({ tipo: fc.constant("agendar" as const), alvo: fc.constantFrom("arte" as const, "peca" as const) }),
      fc.record({ tipo: fc.constantFrom("cancelar" as const, "restaurar" as const), linha: fc.nat(5) }),
      fc.record({ tipo: fc.constantFrom("tirar" as const, "devolver" as const), alvo: fc.constantFrom("arte" as const, "peca" as const) }),
    );

    await fc.assert(
      fc.asyncProperty(fc.array(fc.array(op, { minLength: 2, maxLength: 4 }), { minLength: 1, maxLength: 4 }), async (lotes: Op[][]) => {
        const arteId = await arteDeFeed();
        const pecaId = await pecaDeFeed();
        const fontes = { arte: { tipo: "arte", arteId } as Fonte, peca: { tipo: "peca", pecaId } as Fonte };
        const linhas: number[] = [];
        let apagada: Arte | null = null;

        const rodar = async (o: Op): Promise<unknown> => {
          if (o.tipo === "agendar") {
            const r = await agendar(estudio, { fonte: fontes[o.alvo], midia: "IMAGE", publicaEm: AMANHA + linhas.length * 60_000 });
            if (r.ok) linhas.push(r.filaId);
            return r;
          }
          if ("linha" in o) {
            const linha = linhas[o.linha % Math.max(linhas.length, 1)];
            if (linha === undefined) return null;
            return o.tipo === "cancelar" ? cancelar(linha) : restaurar(linha);
          }
          if (o.alvo === "peca") return o.tipo === "tirar" ? removerPecaPronta(pecaId) : restaurarPecaPronta(estudio.banco, pecaId);
          if (o.tipo === "devolver") return apagada && restaurarArte(estudio.banco, apagada);
          const r = await apagarArte(estudio.banco, arteId);
          if (r && "arte" in r) apagada = r.arte;
          return r;
        };

        for (const lote of lotes) {
          await Promise.all(lote.map(rodar));
          expect(await ocupacoes(fontes.arte, "IMAGE")).toBeLessThanOrEqual(1);
          expect(await ocupacoes(fontes.peca, "IMAGE")).toBeLessThanOrEqual(1);
          expect(await ativasSemFonte([arteId, pecaId])).toEqual([]);
        }
      }),
      { numRuns: 25, seed: 4208 },
    );
  }, 120_000);
});

/** A Graph API da Meta no lugar do fetch: cada media_publish devolve um id novo e fica contado por imagem. */
function grafoFalso() {
  const publicadas = new Map<string, number>();
  const containers = new Map<string, string>();
  const original = globalThis.fetch;
  globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(entrada));
    const corpo = new URLSearchParams(String(init?.body ?? ""));
    if (url.pathname.endsWith("/media")) {
      const id = `c-${crypto.randomUUID()}`;
      containers.set(id, corpo.get("image_url")!);
      return Response.json({ id });
    }
    if (url.pathname.endsWith("/media_publish")) {
      const imagem = containers.get(corpo.get("creation_id")!)!;
      publicadas.set(imagem, (publicadas.get(imagem) ?? 0) + 1);
      return Response.json({ id: `ig-${crypto.randomUUID()}` });
    }
    if (url.searchParams.get("fields") === "status_code") return Response.json({ status_code: "FINISHED" });
    return Response.json({ permalink: null });
  }) as typeof fetch;
  return { publicadas, restaurar: () => void (globalThis.fetch = original) };
}

describe("o tick da fila", () => {
  const ambiente = { IG_USER_ID: process.env.IG_USER_ID, IG_PAGE_TOKEN: process.env.IG_PAGE_TOKEN };
  afterEach(() => {
    setSystemTime();
    Object.assign(process.env, ambiente);
    for (const [k, v] of Object.entries(ambiente)) if (v === undefined) delete process.env[k];
  });

  /** Uma peça agendada para AMANHA. O teste põe o relógio depois da hora para o tick achar a linha vencida. */
  async function agendada(): Promise<{ id: number; pecaId: string }> {
    const pecaId = await pecaDeFeed();
    return { id: await filaId({ fonte: { tipo: "peca", pecaId }, midia: "IMAGE", publicaEm: AMANHA }), pecaId };
  }
  const vencer = () => setSystemTime(new Date(AMANHA + 60_000));

  const statusDa = async (id: number) => (await primeira(q<{ status: string; error: string | null }>`SELECT status, error FROM queue WHERE id = ${id}`))!;

  test("três ticks ao mesmo tempo publicam cada linha vencida uma vez só", async () => {
    process.env.IG_USER_ID = "ig-teste";
    process.env.IG_PAGE_TOKEN = "token-teste";
    const linhas = [await agendada(), await agendada(), await agendada()];
    vencer();
    const grafo = grafoFalso();
    try {
      await Promise.all([tickDaFila(), tickDaFila(), tickDaFila()]);
    } finally {
      grafo.restaurar();
    }

    for (const { id } of linhas) expect((await statusDa(id)).status).toBe("done");
    const publicacoes = await q<{ n: number }>`SELECT count(*)::int AS n FROM publicacoes WHERE peca_id = ANY(${linhas.map((l) => l.pecaId)}::text[]) GROUP BY peca_id`;
    expect(publicacoes.map((p) => p.n)).toEqual([1, 1, 1]);
    expect(Math.max(...grafo.publicadas.values())).toBe(1);
  });

  test("uma linha que ficou em publishing porque o processo morreu no meio termina no tick seguinte, e a peça pode ser agendada de novo", async () => {
    process.env.IG_USER_ID = "ig-teste";
    process.env.IG_PAGE_TOKEN = "token-teste";
    const { id, pecaId } = await agendada();
    vencer();
    const original = globalThis.fetch;
    const chegou = Promise.withResolvers<void>();
    // O processo "morre" quando a Meta é chamada: a promessa nunca volta, como num container derrubado pelo deploy.
    globalThis.fetch = (() => (chegou.resolve(), new Promise(() => {}))) as unknown as typeof fetch;
    void tickDaFila();
    await chegou.promise;
    globalThis.fetch = original;
    expect((await statusDa(id)).status).toBe("publishing");

    // Outras linhas da suíte vencem nesta hora; elas saem pela Meta falsa, nunca pela de verdade.
    setSystemTime(new Date(AMANHA + 60 * 60_000));
    const grafo = grafoFalso();
    await tickDaFila().finally(grafo.restaurar);

    expect(await statusDa(id)).toEqual({ status: "failed", error: expect.stringContaining("interrompida") });
    setSystemTime();
    const deNovo = await agendar(estudio, { fonte: { tipo: "peca", pecaId }, midia: "IMAGE", publicaEm: Date.now() + 86_400_000 });
    expect(deNovo.ok).toBe(true);
  });
});
