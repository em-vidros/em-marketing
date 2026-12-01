import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { estudioDeTeste } from "../../test/estudio";
import { newMediaId } from "../db";
import { rotas } from "./rotas";

// Em produção o Bun responde 500 quando uma rota lança; sem o `error`, o bun test trataria isso como erro do próprio teste.
const server = Bun.serve({ port: 0, routes: rotas({ estudio: estudioDeTeste() }), error: () => new Response("Erro interno.", { status: 500 }) });
const pasta = mkdtempSync(join(tmpdir(), "em-marketing-media-"));
afterAll(() => {
  server.stop(true);
  rmSync(pasta, { recursive: true, force: true });
});

const situacao = fc.constantFrom("no-disco", "apagado-do-disco", "nunca-gravado", "id-desconhecido");

test("GET /media/:id devolve os bytes do arquivo que está no disco, e 404 quando o arquivo sumiu ou o id não existe", async () => {
  await fc.assert(
    fc.asyncProperty(fc.stringMatching(/^[\w .()-]{1,20}$/), fc.uint8Array({ maxLength: 64 }), situacao, async (nome, conteudo, onde) => {
      const caminho = join(pasta, `${crypto.randomUUID()}-${nome}`);
      if (onde === "no-disco" || onde === "apagado-do-disco") writeFileSync(caminho, conteudo);
      const id = onde === "id-desconhecido" ? crypto.randomUUID().replace(/-/g, "") : await newMediaId(caminho);
      if (onde === "apagado-do-disco") rmSync(caminho);

      const res = await fetch(new URL(`/media/${id}`, server.url));

      if (onde === "no-disco") {
        expect([res.status, res.headers.get("content-type")]).toEqual([200, "image/jpeg"]);
        expect(new Uint8Array(await res.arrayBuffer())).toEqual(conteudo);
      } else {
        expect([res.status, await res.json()]).toEqual([404, { erro: "Não encontrado." }]);
      }
    }),
  );
});
