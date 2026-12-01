import { afterAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import fc from "fast-check";
import sharp from "sharp";
import { iaDeTeste } from "../../test/estudio";
import { criarApi } from "./api";
import { arquivosNoDisco } from "./arquivos";
import { banco } from "./banco";
import { referencias } from "./schema";

const quem = { id: "u-prop-api", email: "ana@emvidros.com.br", nome: "Ana", admin: false };

const ia = { ...iaDeTeste(), lerReferencia: async () => ({ leitura: "Fonte bold, fundo chapado.", pilares: [] }) };
const api = criarApi({ banco: banco(), ia, arquivos: arquivosNoDisco(mkdtempSync(join(tmpdir(), "em-prop-api-"))) }, async () => quem);

const ROTAS_DE_SUBIDA = ["/api/arquivos", "/api/referencias"] as const;

const TETO_EM_PIXELS = 40_000_000;

/** O Bun manda o tipo pela extensão do nome do arquivo, então o nome é o que declara o tipo na subida. */
const FORMATOS = [
  { nome: "subida.png", tipo: "image/png", codificar: "png" },
  { nome: "subida.jpg", tipo: "image/jpeg", codificar: "jpeg" },
  { nome: "subida.webp", tipo: "image/webp", codificar: "webp" },
] as const;

type Declarado = (typeof FORMATOS)[number];

afterAll(() => banco().delete(referencias).where(eq(referencias.criadaPor, quem.id)));

function subir(rota: string, bytes: Uint8Array, { nome, tipo }: Declarado) {
  const form = new FormData();
  form.set("arquivo", new File([new Uint8Array(bytes)], nome, { type: tipo }));
  return api.request(`http://localhost${rota}`, { method: "POST", body: form });
}

/** Um PNG de 1 px que declara `largura` × `altura` no cabeçalho: dá para testar o teto sem alocar os pixels. */
async function pngQueDeclara(largura: number, altura: number) {
  const png = Buffer.from(await sharp({ create: { width: 1, height: 1, channels: 3, background: "#FFFFFF" } }).png().toBuffer());
  png.writeUInt32BE(largura, 16);
  png.writeUInt32BE(altura, 20);
  png.writeUInt32BE(Bun.hash.crc32(png.subarray(12, 29)), 29);

  return png;
}

test("a imagem subida entra só quando o conteúdo é do formato que o tipo declara", async () => {
  const formato = fc.constantFrom(...FORMATOS);

  await fc.assert(
    fc.asyncProperty(
      fc.record({ rota: fc.constantFrom(...ROTAS_DE_SUBIDA), conteudo: formato, declarado: formato, largura: fc.integer({ min: 1, max: 16 }), altura: fc.integer({ min: 1, max: 16 }) }),
      async ({ rota, conteudo, declarado, largura, altura }) => {
        const bytes = await sharp({ create: { width: largura, height: altura, channels: 3, background: "#2F646A" } })
          .toFormat(conteudo.codificar)
          .toBuffer();

        const resposta = await subir(rota, bytes, declarado);

        expect(resposta.status).toBe(conteudo === declarado ? 201 : 400);
      },
    ),
    { numRuns: 60 },
  );
});

test("a imagem subida entra só quando cabe em 40 megapixels", async () => {
  const pertoDoTeto = fc
    .record({ largura: fc.integer({ min: 2000, max: 20_000 }), folga: fc.integer({ min: -3, max: 3 }) })
    .map(({ largura, folga }) => ({ largura, altura: Math.max(1, Math.floor(TETO_EM_PIXELS / largura) + folga) }));
  const qualquer = fc.record({ largura: fc.integer({ min: 1, max: 30_000 }), altura: fc.integer({ min: 1, max: 30_000 }) });

  await fc.assert(
    fc.asyncProperty(fc.constantFrom(...ROTAS_DE_SUBIDA), fc.oneof(pertoDoTeto, qualquer), async (rota, { largura, altura }) => {
      const resposta = await subir(rota, await pngQueDeclara(largura, altura), FORMATOS[0]);

      expect(resposta.status).toBe(largura * altura <= TETO_EM_PIXELS ? 201 : 400);
    }),
    { numRuns: 60 },
  );
});
