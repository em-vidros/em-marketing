import { expect, spyOn, test } from "bun:test";
import { generateKeyPairSync, sign } from "node:crypto";
import fc from "fast-check";
import { confirmarEntrada, hubDoAmbiente, iniciarEntrada, voltaSegura, type Hub } from "./entradaPeloHub";

const ESTE_SITE = "https://mkt.exemplo";
const doHub = generateKeyPairSync("ed25519");
const hub: Hub = { url: "https://hub.exemplo", app: "em-marketing", chavePublica: doHub.publicKey.export({ type: "spki", format: "der" }).toString("base64") };

/** Como o Hub assina: Ed25519 sobre o prefixo de uso mais o corpo. */
function bilhete(estado: string) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const corpo = Buffer.from(JSON.stringify({ app: hub.app, pessoa: "p-1", nome: "Carla", email: "carla@emvidros.com.br", cargo: "Marketing", admin: false, estado, exp })).toString("base64url");
  return `${corpo}.${sign(null, Buffer.from(`em-hub/entrada.${corpo}`), doHub.privateKey).toString("base64url")}`;
}

/** Como o navegador guarda: cookie de mesmo nome sobrescreve, e valor vazio apaga. */
function cookies(res: Response, antes = "") {
  const pote = new Map(antes.split("; ").filter(Boolean).map((c) => c.split(/=(.*)/s) as [string, string]));
  for (const c of res.headers.getSetCookie()) {
    const [nome, valor] = c.split(";")[0]!.split(/=(.*)/s) as [string, string];
    if (valor) pote.set(nome, valor);
    else pote.delete(nome);
  }
  return [...pote].map(([nome, valor]) => `${nome}=${valor}`).join("; ");
}

/** Um caminho comum deste site, que a volta precisa manter igual. */
const caminhoComum = fc
  .tuple(fc.array(fc.stringMatching(/^[a-z0-9-]{1,8}$/), { maxLength: 3 }), fc.option(fc.stringMatching(/^[a-z]{1,5}=[a-z0-9]{1,5}$/), { nil: undefined }))
  .map(([partes, busca]) => `/${partes.join("/")}${busca ? `?${busca}` : ""}`);

// Segmentos que o parser de URL normaliza: `.`, `..`, vazio, tab e barra invertida podem juntar duas barras no começo.
const segmento = fc.constantFrom("", ".", "..", "%2e", "\t", "a", "mal.exemplo");
const caminhoTorto = fc.array(fc.tuple(segmento, fc.constantFrom("/", "\\")), { maxLength: 5 }).map((partes) => `/${partes.map(([s, barra]) => s + barra).join("")}x`);

test("a volta, qualquer que seja, fica neste site, e um caminho comum volta igual", () => {
  const qualquer = (arb: fc.Arbitrary<string | null>) => arb.map((volta) => ({ volta, comum: false }));
  fc.assert(
    fc.property(
      fc.oneof(
        { arbitrary: caminhoComum.map((volta) => ({ volta, comum: true })), weight: 2 },
        { arbitrary: qualquer(caminhoTorto), weight: 4 },
        qualquer(fc.string()),
        qualquer(fc.webUrl()),
        qualquer(fc.constant(null)),
      ),
      ({ volta, comum }) => {
        const destino = voltaSegura(volta);
        expect(destino.startsWith("/")).toBe(true);
        expect(new URL(destino, ESTE_SITE).origin).toBe(ESTE_SITE);
        if (comum) expect(destino).toBe(volta as string);
      },
    ),
  );
});

test("um HUB_URL qualquer nunca derruba a ida ao Hub: um endereço válido manda ao Hub, o resto desliga o login pelo Hub", () => {
  const aviso = spyOn(console, "error").mockImplementation(() => {});
  try {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.webUrl().map((url) => ({ url, valido: true })),
          fc.string().map((url) => ({ url, valido: false })),
        ),
        ({ url, valido }) => {
          const res = iniciarEntrada(new Request(`${ESTE_SITE}/api/entrar?volta=/biblioteca`), hubDoAmbiente({ HUB_URL: url, HUB_APP_ID: hub.app, HUB_CHAVE_PUBLICA: hub.chavePublica }));
          expect(res.status).toBe(303);
          const destino = res.headers.get("location")!;
          if (valido) expect(new URL(destino).origin).toBe(new URL(url).origin);
          else if (destino !== "/entrar") expect(new URL(destino).origin).toBe(new URL(url).origin);
        },
      ),
    );
  } finally {
    aviso.mockRestore();
  }
});

test("várias abas indo ao Hub ao mesmo tempo voltam cada uma para a própria volta, em qualquer ordem", async () => {
  const comPermutacao = fc
    .uniqueArray(caminhoComum, { minLength: 2, maxLength: 4 })
    .chain((voltas) => fc.tuple(fc.constant(voltas), fc.shuffledSubarray([...voltas.keys()], { minLength: voltas.length })));
  await fc.assert(
    fc.asyncProperty(comPermutacao, async ([voltas, ordem]) => {
      let pote = "";
      const idas = voltas.map((volta) => {
        const ida = iniciarEntrada(new Request(`${ESTE_SITE}/api/entrar?volta=${encodeURIComponent(volta)}`), hub);
        pote = cookies(ida, pote);
        return { volta, estado: new URL(ida.headers.get("location")!).searchParams.get("estado")! };
      });
      for (const i of ordem) {
        const { volta, estado } = idas[i]!;
        const corpo = new URLSearchParams({ token: bilhete(estado), estado });
        const res = await confirmarEntrada(new Request(`${ESTE_SITE}/api/entrar`, { method: "POST", headers: { cookie: pote }, body: corpo }), hub);
        pote = cookies(res, pote);
        expect(res.headers.get("location")).toBe(volta);
      }
    }),
    { numRuns: 20 },
  );
});
