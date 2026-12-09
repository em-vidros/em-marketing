import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { sql } from "drizzle-orm";
import { GERACAO } from "../domain/art/arquivo";
import { criarApi } from "./api";
import { arquivosNoDisco } from "./arquivos";
import { banco } from "./banco";
import { AJUSTES_NEUTROS, FORMATOS, type Formato } from "./camadas";
import type { Ia } from "./ia";
import { artes, referencias } from "./schema";

const ana = { id: "u-ana", email: "ana@emvidros.com.br", nome: "Ana", admin: false };

const cenaFalsa = (formato: Formato) =>
  sharp({ create: { width: FORMATOS[formato].largura, height: FORMATOS[formato].altura, channels: 3, background: "#E4E1D8" } }).jpeg().toBuffer();

/** As âncoras que o diretor de arte recebeu em cada arte: a leitura e se a imagem veio junto. */
let ancorasRecebidas: { leitura: string | null; comImagem: boolean }[][] = [];
let imagensLidas = 0;
let pecasLidas = 0;
const iaFalsa: Ia = {
  lerReferencia: async () => (imagensLidas++, { leitura: "Par de fontes bold e fina, ilustração chapada, foco no canto esquerdo.", pilares: ["AUTORIDADE", "MARCA"] }),
  lerPecaPronta: async () => (pecasLidas++, { texto: "Café da manhã\ncom vidraceiros\n28 de novembro, 7h", tema: "convite para o café da manhã com vidraceiros", pilar: "GENTE" }),
  dirigirCena: async ({ ancoras }) => {
    ancorasRecebidas.push(ancoras.map((a) => ({ leitura: a.origem === "biblioteca" ? a.leitura : null, comImagem: a.imagem.byteLength > 0 })));
    return {
      conceito: { resumo: "Textura de vidro sobre fundo claro.", cena: "glass texture on a light ground" },
      plano: { titulo: "Vidro temperado aguenta o dia a dia", apoio: "Box sob medida em 7 dias", display: false, fundoEscuro: false },
    };
  },
  gerarCena: async (_prompt, formato) => cenaFalsa(formato),
  lerElementos: async () => {
    separacoes.leituras++;
    return {
      textos: [
        { texto: "Box temperado\npronta entrega", x: 80, y: 120, largura: 600, altura: 200, tamanho: 80, fonte: "Poppins", peso: "600", cor: "#2f646a", alinhamento: "esquerda" },
      ],
      logo: { x: 826, y: 1128, largura: 190, altura: 158, variante: "cor", selo: false },
    };
  },
  apagarAreas: async (_imagem, formato, areas) => {
    separacoes.areas.push(...areas);
    return sharp({ create: { width: GERACAO[formato].largura, height: GERACAO[formato].altura, channels: 3, background: "#E4E1D8" } }).png().toBuffer();
  },
};

let separacoes = { leituras: 0, areas: [] as { x: number; y: number; largura: number; altura: number }[] };
let arquivos: ReturnType<typeof arquivosNoDisco>;

let api: ReturnType<typeof criarApi>;

beforeEach(async () => {
  ancorasRecebidas = [];
  imagensLidas = 0;
  separacoes = { leituras: 0, areas: [] };
  // O banco é o do preload, de todos os arquivos de teste; cada caso começa sem referências nem artes.
  await banco().delete(referencias);
  await banco().delete(artes);
  arquivos = arquivosNoDisco(mkdtempSync(join(tmpdir(), "em-v2-")));
  api = criarApi({ banco: banco(), ia: iaFalsa, arquivos }, async (req) => (req.headers.get("x-teste") === "ana" ? ana : null));
});

const pedir = (caminho: string, init: RequestInit = {}) =>
  api.request(`http://localhost${caminho}`, { ...init, headers: { "x-teste": "ana", ...(init.headers as Record<string, string>) } });

const json = (corpo: unknown) => ({ body: JSON.stringify(corpo), headers: { "content-type": "application/json" } });

async function enviarReferencia() {
  const form = new FormData();
  form.set("arquivo", new File([await cenaFalsa("feed")], "ref.jpg", { type: "image/jpeg" }));
  return pedir("/api/referencias", { method: "POST", body: form });
}

describe("biblioteca de referências", () => {
  test("enviar, corrigir a leitura, remover e desfazer", async () => {
    const enviada = await enviarReferencia();
    expect(enviada.status).toBe(201);
    const ref = await enviada.json();
    expect(ref).toMatchObject({ leitura: expect.stringContaining("Par de fontes"), pilares: ["AUTORIDADE", "MARCA"] });

    const editada = await pedir(`/api/referencias/${ref.id}`, { method: "PATCH", ...json({ leitura: "Só a fonte bold." }) });
    expect(await editada.json()).toMatchObject({ leitura: "Só a fonte bold.", leituraEditadaPor: "u-ana" });

    expect((await pedir(`/api/referencias/${ref.id}`, { method: "DELETE" })).status).toBe(204);
    expect(await (await pedir("/api/referencias")).json()).toEqual([]);

    expect((await pedir(`/api/referencias/${ref.id}/restaurar`, { method: "POST" })).status).toBe(200);
    expect((await (await pedir("/api/referencias")).json()).map((r: { id: string }) => r.id)).toEqual([ref.id]);

    const imagem = await pedir(`/api/arquivos/${ref.arquivo}`);
    expect(imagem.headers.get("content-type")).toBe("image/jpeg");
  });

  test("recusa arquivo que não é imagem", async () => {
    const form = new FormData();
    form.set("arquivo", new File(["oi"], "nota.txt", { type: "text/plain" }));
    const r = await pedir("/api/referencias", { method: "POST", body: form });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ erro: "A referência precisa ser PNG, JPEG ou WebP." });
  });
});

describe("imagem colada no chat", () => {
  const subir = (arquivo: File) => {
    const form = new FormData();
    form.set("arquivo", arquivo);
    return pedir("/api/arquivos", { method: "POST", body: form });
  };
  const colar = async () => (await (await subir(new File([await cenaFalsa("feed")], "colada.jpg", { type: "image/jpeg" }))).json()).chave as string;
  const arquivosDaBiblioteca = async () => ((await (await pedir("/api/referencias")).json()) as { arquivo: string }[]).map((r) => r.arquivo);

  /** Um PNG que declara 8000 × 5001 px no cabeçalho e não traz os pixels: o teto recusa sem decodificar. */
  async function pngDe40Megapixels() {
    const png = Buffer.from(await sharp({ create: { width: 1, height: 1, channels: 3, background: "#FFFFFF" } }).png().toBuffer());
    png.writeUInt32BE(8000, 16);
    png.writeUInt32BE(5001, 20);
    png.writeUInt32BE(Bun.hash.crc32(png.subarray(12, 29)), 29);
    return png;
  }

  test("sobe sem a IA ler e sem entrar na Biblioteca; recusa o que não é PNG, JPEG ou WebP, o que passa de 10 MB, o que não abre, o que mente o tipo e o que passa de 40 megapixels", async () => {
    const chave = await colar();
    const grande = new File([new Uint8Array(10 * 1024 * 1024 + 1)], "grande.png", { type: "image/png" });
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#FFFFFF" } }).png().toBuffer();
    const recusas = await Promise.all([
      subir(new File(["%PDF"], "planta.pdf", { type: "application/pdf" })),
      subir(grande),
      subir(new File(["não é imagem"], "quebrada.png", { type: "image/png" })),
      subir(new File([png], "disfarcada.jpg", { type: "image/jpeg" })),
      subir(new File([await pngDe40Megapixels()], "enorme.png", { type: "image/png" })),
    ]);

    expect((await pedir(`/api/arquivos/${chave}`)).status).toBe(200);
    expect(imagensLidas).toBe(0);
    expect(await arquivosDaBiblioteca()).toEqual([]);
    expect(await Promise.all(recusas.map(async (r) => [r.status, (await r.json()).erro]))).toEqual([
      [400, "A imagem precisa ser PNG, JPEG ou WebP."],
      [400, "A imagem passa de 10 MB."],
      [400, "Não deu para ler essa imagem. Confira se o arquivo não está corrompido."],
      [400, "O conteúdo do arquivo não é PNG, JPEG ou WebP."],
      [400, "A imagem passa de 40 megapixels. Reduza e tente de novo."],
    ]);
  });

  test("guardar na Biblioteca usa o mesmo arquivo; guardar de novo devolve a mesma referência, e depois de desfazer ela volta sem a IA ler outra vez", async () => {
    const chave = await colar();
    const guardar = async () => (await pedir(`/api/arquivos/${chave}/referencia`, { method: "POST" })).json() as Promise<{ id: string; arquivo: string; criada: boolean }>;

    const guardada = await guardar();
    const deNovo = await guardar();
    const naBiblioteca = await arquivosDaBiblioteca();
    await pedir(`/api/referencias/${guardada.id}`, { method: "DELETE" });
    const depoisDeDesfazer = await arquivosDaBiblioteca();
    const deVolta = await guardar();

    expect(guardada).toMatchObject({ arquivo: chave, criada: true });
    expect(deNovo).toMatchObject({ id: guardada.id, criada: false });
    expect(naBiblioteca).toEqual([chave]);
    expect(depoisDeDesfazer).toEqual([]);
    expect(deVolta).toMatchObject({ id: guardada.id, criada: true });
    expect(imagensLidas).toBe(1);
    expect((await pedir(`/api/arquivos/${crypto.randomUUID()}.png/referencia`, { method: "POST" })).status).toBe(404);
  });

  test("dois cliques ao mesmo tempo em Guardar criam uma referência só, e só um deles a criou", async () => {
    const chave = await colar();
    const guardar = async () => (await pedir(`/api/arquivos/${chave}/referencia`, { method: "POST" })).json() as Promise<{ id: string; criada: boolean }>;

    const [a, b] = await Promise.all([guardar(), guardar()]);

    expect(a.id).toBe(b.id);
    expect([a.criada, b.criada].toSorted()).toEqual([false, true]);
    expect(await arquivosDaBiblioteca()).toEqual([chave]);
  });
});

describe("artes", () => {
  test("duas pessoas na mesma arte: quem grava por cima de uma versão velha recebe 409 e não apaga a edição da outra", async () => {
    const arte = await (await pedir("/api/artes", { method: "POST", ...json({ pedido: "Post sobre espelho", formato: "feed" }) })).json();
    const comTitulo = (texto: string) => arte.camadas.map((c: { id: string }) => (c.id === "titulo" ? { ...c, texto } : c));
    const gravar = (texto: string, base: string) =>
      pedir(`/api/artes/${arte.id}`, { method: "PUT", body: JSON.stringify({ camadas: comTitulo(texto), ajustes: AJUSTES_NEUTROS }), headers: { "content-type": "application/json", "if-match": base } });

    const daAna = await gravar("Da Ana", arte.atualizadaEm);
    expect(daAna.status).toBe(200);
    const doBeto = await gravar("Do Beto", arte.atualizadaEm);
    expect(doBeto.status).toBe(409);
    expect((await doBeto.json()).arte.camadas.find((c: { id: string }) => c.id === "titulo").texto).toBe("Da Ana");
    expect((await gravar("Da Ana de novo", (await daAna.json()).atualizadaEm)).status).toBe(200);
  });

  test("cria com as referências da biblioteca, imagem e leitura, edita as camadas e renderiza o PNG no tamanho do formato", async () => {
    await enviarReferencia();
    const criada = await pedir("/api/artes", { method: "POST", ...json({ pedido: "Post sobre box de banheiro", formato: "story" }) });
    expect(criada.status).toBe(201);
    const arte = await criada.json();
    expect(ancorasRecebidas).toEqual([[{ leitura: "Par de fontes bold e fina, ilustração chapada, foco no canto esquerdo.", comImagem: true }]]);
    expect(arte.camadas.map((c: { id: string }) => c.id)).toEqual(["titulo", "apoio", "logo"]);

    const camadas = arte.camadas.map((c: { id: string }) => (c.id === "titulo" ? { ...c, texto: "Box que dura", cor: "#63B5AF" } : c));
    expect(arte.ajustes).toEqual(AJUSTES_NEUTROS);
    const ajustes = { ...AJUSTES_NEUTROS, brilho: 1.2, desfoque: 4 };
    const trocada = await pedir(`/api/artes/${arte.id}`, { method: "PUT", ...json({ camadas, ajustes }) });
    expect(await trocada.json()).toMatchObject({ camadas: [{ texto: "Box que dura", cor: "#63B5AF" }, {}, {}], ajustes });

    const png = await pedir(`/api/artes/${arte.id}/png`);
    expect(png.headers.get("content-type")).toBe("image/png");
    const { width, height } = await sharp(Buffer.from(await png.arrayBuffer())).metadata();
    expect({ width, height }).toEqual({ width: 1080, height: 1920 });
  });

  test("um SVG enviado vira PNG, entra como camada e aparece no render no lugar certo", async () => {
    const arte = await (await pedir("/api/artes", { method: "POST", ...json({ pedido: "Post de teste", formato: "feed" }) })).json();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#FF0000"/></svg>';
    const form = new FormData();
    form.set("arquivo", new File([svg], "selo.svg", { type: "image/svg+xml" }));
    const enviada = await pedir(`/api/artes/${arte.id}/imagens`, { method: "POST", body: form });
    expect(enviada.status).toBe(201);
    const { chave, proporcao } = await enviada.json();
    expect(chave).toMatch(/\.png$/);
    expect(proporcao).toBeCloseTo(0.5);

    const camadas = [{ id: "selo", tipo: "imagem", chave, proporcao, x: 100, y: 100, largura: 400 }];
    expect((await pedir(`/api/artes/${arte.id}`, { method: "PUT", ...json({ camadas, ajustes: AJUSTES_NEUTROS }) })).status).toBe(200);
    const png = Buffer.from(await (await pedir(`/api/artes/${arte.id}/png`)).arrayBuffer());
    const { data } = await sharp(png).extract({ left: 300, top: 200, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
    expect([...data.subarray(0, 3)]).toEqual([255, 0, 0]);
  });

  test("texto dentro do SVG sai com a fonte da marca, mesmo sem fontes no servidor", async () => {
    const arte = await (await pedir("/api/artes", { method: "POST", ...json({ pedido: "Post de teste", formato: "feed" }) })).json();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#000"/><text x="20" y="150" font-size="140" fill="#fff">EM</text></svg>';
    const form = new FormData();
    form.set("arquivo", new File([svg], "texto.svg", { type: "image/svg+xml" }));
    const { chave } = await (await pedir(`/api/artes/${arte.id}/imagens`, { method: "POST", body: form })).json();
    const png = Buffer.from(await (await pedir(`/api/arquivos/${chave}`)).arrayBuffer());
    const px = await sharp(png).greyscale().raw().toBuffer();
    expect(px.filter((v) => v > 200).length).toBeGreaterThan(1000);
  });

  test("o PNG gira a camada em torno do centro, aplica a opacidade e trata a cena com os ajustes", async () => {
    const arte = await (await pedir("/api/artes", { method: "POST", ...json({ pedido: "Post de teste", formato: "feed" }) })).json();
    const faixa = { id: "faixa", tipo: "forma", cor: "#FF0000", x: 100, y: 500, largura: 400, altura: 40, raio: 0, rotacao: 90 };
    const veu = { id: "veu", tipo: "forma", cor: "#000000", x: 700, y: 100, largura: 200, altura: 200, raio: 0, opacidade: 0.5 };
    const ajustes = { ...AJUSTES_NEUTROS, brilho: 0.5 };
    expect((await pedir(`/api/artes/${arte.id}`, { method: "PUT", ...json({ camadas: [faixa, veu], ajustes }) })).status).toBe(200);

    const png = Buffer.from(await (await pedir(`/api/artes/${arte.id}/png`)).arrayBuffer());
    const cor = async (left: number, top: number) => [...(await sharp(png).extract({ left, top, width: 1, height: 1 }).raw().toBuffer()).subarray(0, 3)];
    // Em pé, a faixa ocupa x 280..320 e y 320..720; deitada ocuparia y 500..540.
    expect(await cor(300, 340)).toEqual([255, 0, 0]);
    expect(await cor(150, 520)).not.toEqual([255, 0, 0]);
    // A cena #E4E1D8 com brilho 0.5, e meio preto por cima dela.
    const cena = await cor(50, 1000);
    expect(cena.map((v, i) => Math.abs(v - [114, 113, 108][i]!) <= 2)).toEqual([true, true, true]);
    const sobVeu = await cor(800, 200);
    expect(sobVeu.map((v, i) => Math.abs(v - cena[i]! / 2) <= 2)).toEqual([true, true, true]);
  });

  test("recusa arquivo de camada que não é imagem", async () => {
    const arte = await (await pedir("/api/artes", { method: "POST", ...json({ pedido: "Post de teste", formato: "feed" }) })).json();
    const form = new FormData();
    form.set("arquivo", new File(["oi"], "nota.txt", { type: "text/plain" }));
    expect((await pedir(`/api/artes/${arte.id}/imagens`, { method: "POST", body: form })).status).toBe(400);
  });

  test("a fonte do texto pode ser qualquer família do catálogo, no peso que ela tem; a da marca grava sem rede", async () => {
    const catalogo = [
      { family: "Montserrat", weights: [400, 800], styles: ["normal", "italic"], subsets: ["latin", "latin-ext"], category: "sans-serif", type: "google" },
      { family: "Noto Sans JP", weights: [400], styles: ["normal"], subsets: ["japanese"], category: "sans-serif", type: "google" },
    ];
    const pedidos: string[] = [];
    const rede = spyOn(globalThis, "fetch").mockImplementation((async (url: string) => (pedidos.push(String(url)), Response.json(catalogo))) as typeof fetch);

    const arte = await (await pedir("/api/artes", { method: "POST", ...json({ pedido: "Post de teste", formato: "feed" }) })).json();
    const comTitulo = (titulo: object) => arte.camadas.map((c: { id: string }) => (c.id === "titulo" ? { ...c, ...titulo } : c));
    const gravar = (titulo: object) => pedir(`/api/artes/${arte.id}`, { method: "PUT", ...json({ camadas: comTitulo(titulo), ajustes: AJUSTES_NEUTROS }) });

    try {
      expect((await gravar({})).status).toBe(200);
      expect(pedidos).toEqual([]);

      const semPeso = await gravar({ fonte: "Montserrat", peso: 300 });
      expect(await semPeso.json()).toEqual({ erro: "A fonte Montserrat não tem o peso 300." });

      const semLatin = await gravar({ fonte: "Noto Sans JP", peso: 400 });
      expect(await semLatin.json()).toEqual({ erro: "A fonte Noto Sans JP não está no catálogo." });

      const gravada = await gravar({ fonte: "Montserrat", peso: 800 });
      expect(gravada.status).toBe(200);
      expect((await gravada.json()).camadas[0]).toMatchObject({ fonte: "Montserrat", peso: 800 });
    } finally {
      rede.mockRestore();
    }
  });
});

describe("imagem antiga no editor", () => {
  const NO_NEON = sql`'2026-11-19T14:46:59.723790Z'::timestamptz`;

  test("separa o texto e o logo desenhados na imagem em camadas, uma vez só, e apaga as áreas deles da cena", async () => {
    const original = await arquivos.salvar(await cenaFalsa("feed"), "jpg");
    const [antiga] = await banco()
      .insert(artes)
      // O Neon grava o defaultNow() com microssegundos, que a Date do JS corta; o relógio do PGlite para no milissegundo.
      .values({ pedido: "Post 7, variação 2: arts/post7.jpg", formato: "feed", cena: original, promptDaCena: "Box", referencias: [], camadas: [], criadaPor: "u-ana", criadaEm: NO_NEON, atualizadaEm: NO_NEON })
      .returning();
    const antes = await (await pedir(`/api/artes/${antiga!.id}`)).json();

    const separada = await (await pedir(`/api/artes/${antiga!.id}/separar`, { method: "POST" })).json();
    const depois = await (await pedir(`/api/artes/${antiga!.id}`)).json();
    await pedir(`/api/artes/${antiga!.id}/separar`, { method: "POST" });

    expect(antes.separavel).toBe(true);
    expect(separada.cena).not.toBe(original);
    expect(separada.camadas).toEqual([
      expect.objectContaining({ tipo: "texto", texto: "Box temperado\npronta entrega", fonte: "Poppins", peso: 600, tamanho: 80, cor: "#2F646A", x: 80, y: 120, entrelinha: 1.25 }),
      { id: "logo", tipo: "logo", variante: "cor", x: 826, y: 1128, largura: 190 },
    ]);
    expect(separacoes.areas).toEqual([
      { x: 52, y: 92, largura: 656, altura: 256 },
      { x: 798, y: 1100, largura: 246, altura: 214 },
    ]);
    expect(depois.separavel).toBe(false);
    expect(separacoes.leituras).toBe(1);
  });
});

describe("acesso", () => {
  test("sem sessão dá 401 e id que não é uuid dá 404", async () => {
    expect((await api.request("http://localhost/api/artes")).status).toBe(401);
    expect((await pedir("/api/artes/123/png")).status).toBe(404);
  });
});
