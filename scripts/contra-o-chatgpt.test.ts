import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import sharp from "sharp";
import { custoDe } from "../src/domain/precos";
import { MODELO_DE_IMAGEM, MODELO_DE_TEXTO } from "../src/openai";
import { fetchComTeto, lerCustos, montarPares, TetoAtingido } from "./contra-o-chatgpt";

const pastaTemporaria = () => mkdtempSync(join(tmpdir(), "contra-o-chatgpt-"));

describe("fetchComTeto", () => {
  const ESTIMATIVA = { imagem: 0.07, texto: 0.004 };
  const CAMINHO = { imagem: "/images/edits", texto: "/responses" } as const;
  const custoReal = (chamada: "imagem" | "texto", saida: number) =>
    custoDe({ modelo: chamada === "imagem" ? MODELO_DE_IMAGEM : MODELO_DE_TEXTO, entrada: 1_000, saida })!;

  test("nenhuma imagem sai, para a OpenAI ou para o proxy de OPENAI_BASE_URL, se o custo acumulado entre rodadas mais a estimativa dela passar do teto, e a reserva já conta durante a chamada", async () => {
    const pasta = pastaTemporaria();
    const centavos = (maximo: number) => fc.integer({ min: 0, max: maximo }).map((c) => c / 100);
    const linhaAnterior = fc.record({ estado: fc.constantFrom("reservada", "medida", "estimada"), custo: centavos(50) });
    const base = fc.constantFrom("https://api.openai.com/v1", "http://localhost:3099/v1");
    const chamada = fc.record({ tipo: fc.constantFrom("imagem", "texto"), base, saida: fc.integer({ min: 0, max: 6_000 }) });

    await fc.assert(
      fc.asyncProperty(centavos(200), fc.array(linhaAnterior, { maxLength: 4 }), fc.array(chamada, { maxLength: 20 }), async (teto, anteriores, chamadas) => {
        const arquivo = join(pasta, `${crypto.randomUUID()}.json`);
        const linhas = anteriores.map((l, i) => ({ id: `anterior-${i}`, em: "2026-12-01T00:00:00.000Z", chamada: "imagem", ...l }));
        await Bun.write(arquivo, JSON.stringify({ linhas }));
        let acumulado = anteriores.reduce((soma, l) => soma + l.custo, 0);

        for (const { tipo, base, saida } of chamadas) {
          let chegou = false;
          let contadoNaRede = 0;
          const rede = (async () => {
            chegou = true;
            contadoNaRede = (await lerCustos(arquivo)).linhas.reduce((soma, l) => soma + l.custo, 0);
            return Response.json({ model: tipo === "texto" ? MODELO_DE_TEXTO : undefined, usage: { input_tokens: 1_000, output_tokens: saida } });
          }) as unknown as typeof fetch;

          const resposta = await fetchComTeto({ arquivo, teto, estimativa: ESTIMATIVA, rede })(`${base}${CAMINHO[tipo]}`, { method: "POST" }).catch((erro: unknown) => erro);

          const podia = tipo === "texto" || acumulado + ESTIMATIVA.imagem <= teto;

          expect(chegou).toBe(podia);
          if (!podia) expect(resposta).toBeInstanceOf(TetoAtingido);
          if (tipo === "imagem" && chegou) expect(contadoNaRede).toBeCloseTo(acumulado + ESTIMATIVA.imagem, 10);
          if (chegou) acumulado += custoReal(tipo, saida);
          expect((await lerCustos(arquivo)).linhas.reduce((soma, l) => soma + l.custo, 0)).toBeCloseTo(acumulado, 10);
        }
      }),
      { numRuns: 60 },
    );
  });
});

describe("montarPares", () => {
  const imagem = (cor: string) => sharp({ create: { width: 1080, height: 1350, channels: 3, background: cor } });
  const corDominante = async (caminho: string) => {
    const { channels } = await sharp(caminho).stats();
    return channels[0]!.mean > channels[2]!.mean ? "vermelho" : "azul";
  };

  test("os pares não dizem qual lado é o nosso, a chave devolve cada lado à origem e a falta de imagem do ChatGPT vira lista", async () => {
    const pasta = pastaTemporaria();
    for (const numero of ["01", "02", "03", "04"]) await imagem("#D02020").jpeg().toFile(join(pasta, `nosso-${numero}.jpg`));
    for (const numero of ["01", "02", "03"]) await imagem("#2050D0").png().toFile(join(pasta, `chatgpt-${numero}.png`));

    const pares = await montarPares(pasta, 7);
    const chave: { semente: number; nosso: Record<string, "A" | "B"> } = await Bun.file(join(pasta, "chave.json")).json();

    expect(pares.faltamChatgpt).toEqual(["04", "05", "06", "07", "08", "09", "10"]);
    expect(readdirSync(join(pasta, "pares")).sort()).toEqual(["01-A.jpg", "01-B.jpg", "02-A.jpg", "02-B.jpg", "03-A.jpg", "03-B.jpg"]);
    expect(new Set(Object.values(chave.nosso))).toEqual(new Set(["A", "B"]));
    for (const numero of ["01", "02", "03"]) {
      const nosso = join(pasta, "pares", `${numero}-${chave.nosso[numero]}.jpg`);
      const outro = join(pasta, "pares", `${numero}-${chave.nosso[numero] === "A" ? "B" : "A"}.jpg`);
      expect([await corDominante(nosso), await corDominante(outro)]).toEqual(["vermelho", "azul"]);
      for (const caminho of [nosso, outro]) expect(await sharp(caminho).metadata()).toMatchObject({ format: "jpeg", width: 1080, height: 1350 });
    }

    await montarPares(pasta, null);
    expect(await Bun.file(join(pasta, "chave.json")).json()).toEqual(chave);
  });
});
