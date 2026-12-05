import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { urlDaMidia } from "../db";

const pasta = mkdtempSync(join(tmpdir(), "em-marketing-midia-"));
afterAll(() => rmSync(pasta, { recursive: true, force: true }));

/** Refazer uma arte grava outro conteúdo no mesmo caminho, com o mtime adiante; ler é a tela pedir a URL dela. */
const passo = fc.oneof(
  fc.record({ tipo: fc.constant("refazer" as const), conteudo: fc.string(), segundos: fc.integer({ min: 1, max: 10_000 }) }),
  fc.constant({ tipo: "ler" as const }),
);

function gravar(caminho: string, conteudo: string, mtime: number) {
  writeFileSync(caminho, conteudo);
  utimesSync(caminho, mtime, mtime);
}

test("a URL /media de uma arte muda a cada vez que ela é refeita no mesmo caminho, e só então", async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(passo, { minLength: 1, maxLength: 8 }), async (passos) => {
      const caminho = join(pasta, `${crypto.randomUUID()}.jpg`);
      let mtime = 1_700_000_000;
      gravar(caminho, "primeira", mtime);

      const lidas: { versao: number; url: string }[] = [];
      let versao = 0;

      for (const p of passos) {
        if (p.tipo === "ler") {
          lidas.push({ versao, url: await urlDaMidia(caminho) });
          continue;
        }
        mtime += p.segundos;
        gravar(caminho, p.conteudo, mtime);
        versao++;
      }

      for (const a of lidas) for (const b of lidas) expect([a.versao, b.versao, a.url === b.url]).toEqual([a.versao, b.versao, a.versao === b.versao]);
    }),
    { numRuns: 40 },
  );
});
