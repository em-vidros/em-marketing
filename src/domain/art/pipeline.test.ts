import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import sharp from "sharp";
import type { generateArt } from "./generate";
import { REGRA_DO_TEXTO } from "./conferencia";
import type { Conceito, TresConceitos } from "./conceito";
import { deriveStory, generate3Arts, type Ancora, type ArtVariant, type Brief, type IaDaArte } from "./pipeline";
import { politicaDaMarca, promptDoPost } from "./prompt";

const brief: Brief = { pilar: "AUTORIDADE", tema: "espessura certa por aplicação", angulo: "box e guarda-corpo", precisaFotoReal: false };
const conceito = (n: number, rotulos: string[] = []): Conceito => ({
  resumo: `Ideia ${n}`,
  cena: `scene of concept ${n}`,
  tipografia: `type treatment ${n}`,
  rotulos,
  logo: "inferior-direito",
  paleta: "marca",
  lugares: [],
});
const tres = (rotulos: string[][] = [[], [], []]): TresConceitos => [conceito(1, rotulos[0]), conceito(2, rotulos[1]), conceito(3, rotulos[2])];
const ANCORAS: (Ancora | undefined)[] = [{ origem: "biblioteca", id: "r", arquivo: "r.png", leitura: "Faixa teal sob foto de arquitetura." }, { origem: "pedido", arquivo: "p.png" }, undefined];

describe("promptDoPost", () => {
  test("todo prompt pinta cada texto entre aspas, proíbe outro texto e leva a política da marca, com e sem referência", () => {
    for (const ancora of ANCORAS) {
      const prompt = promptDoPost({ formato: "feed", brief, texto: { headline: "Vidro certo", apoio: "Espessura por aplicação", blocos: [] }, conceito: conceito(1, ["box", "guarda-corpo"]), ancora, anexos: 1 });
      for (const linha of ['Headline: "Vidro certo"', 'Support line: "Espessura por aplicação"', 'Label: "box"', 'Label: "guarda-corpo"']) expect(prompt).toContain(linha);
      expect(prompt).toContain("No other text anywhere in the image");
      expect(prompt).toContain(politicaDaMarca("marca"));
      expect(prompt).toContain("scene of concept 1");
      expect(prompt).toContain("type treatment 1");
    }
  });

  test("story declara as zonas seguras corretas do §6.2 e o feed não", () => {
    const story = promptDoPost({ formato: "stories", brief, texto: { headline: "H", blocos: [] }, conceito: conceito(1), anexos: 0 });
    expect(story).toContain("top 250px");
    expect(story).toContain("bottom 340px");
    expect(story).toContain("80px side margins");
    expect(promptDoPost({ formato: "feed", brief, texto: { headline: "H", blocos: [] }, conceito: conceito(1), anexos: 0 })).not.toContain("340px");
  });

  test("apoio só entra no feed", () => {
    const comApoio = (formato: "feed" | "stories") => promptDoPost({ formato, brief, texto: { headline: "H", apoio: "linha de apoio", blocos: [] }, conceito: conceito(1), anexos: 0 });
    expect(comApoio("feed")).toContain("linha de apoio");
    expect(comApoio("stories")).not.toContain("linha de apoio");
  });

  test("o estilo que o usuário pediu entra no prompt e manda sobre o visual da referência", () => {
    const prompt = promptDoPost({ formato: "feed", brief, texto: { headline: "H", blocos: [] }, conceito: conceito(1), ancora: ANCORAS[0], anexos: 0, direcao: "ilustração flat com traço de giz" });
    expect(prompt).toContain("overrides the visual language");
    expect(prompt).toContain("ilustração flat com traço de giz");
  });
});

describe("generate3Arts", () => {
  type Pedido = Parameters<typeof generateArt>[0];

  async function gerarComFalso(opts: Pick<Parameters<typeof generate3Arts>[0], "referencias" | "anexos">, cor = "#F0EFEA") {
    const pedidos: Pedido[] = [];
    const cena = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: cor } }).jpeg().toBuffer();
    const gerar = async (pedido: Pedido) => (pedidos.push(pedido), cena);

    const artes: ArtVariant[] = await generate3Arts(
      { postId: 990_001, brief, formato: "feed", headline: "Vidro certo", blocos: [], ...opts },
      { dirigir: async () => tres(), gerar, lerTexto: async () => ["Vidro certo"] },
    );
    for (const a of artes) rmSync(a.path, { force: true });

    return { artes, pedidos };
  }

  test("a variação i pinta o conceito i sobre a referência i: a imagem dela vai primeiro, a leitura dela vai no prompt e as imagens coladas vão depois", async () => {
    const referencias = ["a", "b", "c"].map((id, i) => ({ origem: "biblioteca" as const, id, arquivo: `${id}.png`, leitura: `leitura da ${id}`, imagem: new Uint8Array([i + 1]) }));
    const colada = new Uint8Array([9]);
    const { artes, pedidos } = await gerarComFalso({ referencias, anexos: [colada] });

    expect(artes.map((a) => [a.ancora, a.conceito?.cena])).toEqual(referencias.map(({ imagem: _, ...ancora }, i) => [ancora, `scene of concept ${i + 1}`]));
    for (const [i, r] of referencias.entries()) {
      const pedido = pedidos.find((p) => p.prompt.includes(r.leitura));
      expect(pedido?.referencias).toEqual([r.imagem, colada]);
      expect(pedido?.prompt).toContain(`scene of concept ${i + 1}`);
    }
  });

  test("os rótulos que não estão no brief nem na headline ficam fora do prompt, e cada variação confere a grafia dos rótulos dela", async () => {
    const pedidos: Pedido[] = [];
    const cena = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#F0EFEA" } }).jpeg().toBuffer();
    const artes = await generate3Arts(
      { postId: 990_005, brief, formato: "feed", headline: "Vidro certo", apoio: "Sem erro de grafia", blocos: [], referencias: [], anexos: [] },
      {
        dirigir: async () => tres([["Box", "5 anos de garantia"], ["guarda-corpo"], []]),
        gerar: async (pedido) => (pedidos.push(pedido), cena),
        lerTexto: async () => ["Vidro certo", "Sem erro de grafia"],
      },
    );
    for (const a of artes) rmSync(a.path, { force: true });

    expect(artes.map((a) => a.conceito?.rotulos)).toEqual([["Box"], ["guarda-corpo"], []]);
    expect(pedidos.some((p) => p.prompt.includes("garantia"))).toBe(false);
    expect(artes.map((a) => a.problemas.filter((p) => p.regra === REGRA_DO_TEXTO).map((p) => p.detalhe))).toEqual([
      ['Na arte, faltou "Box".'],
      ['Na arte, faltou "guarda"; faltou "corpo".'],
      [],
    ]);
  });

  test("com a Biblioteca vazia, as 3 variações saem no visual da casa, sem imagem de referência", async () => {
    const { artes, pedidos } = await gerarComFalso({ referencias: [], anexos: [] });

    expect(artes.map((a) => a.ancora)).toEqual([null, null, null]);
    expect(pedidos.map((p) => [p.referencias, p.prompt.includes("house look")])).toEqual([
      [[], true],
      [[], true],
      [[], true],
    ]);
  });

  test("o gate de paleta só mede a arte no visual da casa: a variação de uma referência e a story derivada dela pulam a checagem", async () => {
    const vermelho = "#D02020";
    const temPaleta = (a: { problemas: { regra: string }[] }) => a.problemas.some((p) => p.regra === "§4.1 paleta");
    const referencia = { origem: "biblioteca" as const, id: "foto", arquivo: "foto.png", leitura: "foto de obra", imagem: new Uint8Array([1]) };

    const daReferencia = await gerarComFalso({ referencias: [referencia], anexos: [] }, vermelho);
    const daCasa = await gerarComFalso({ referencias: [], anexos: [] }, vermelho);
    expect(daReferencia.artes.map(temPaleta)).toEqual([false, false, false]);
    expect(daCasa.artes.map(temPaleta)).toEqual([true, true, true]);

    const story = await sharp({ create: { width: 1080, height: 1920, channels: 3, background: vermelho } }).jpeg().toBuffer();
    const derivar = async (chosen: ArtVariant) => {
      const derivada = await deriveStory({ postId: 990_002, brief, headline: "Vidro certo", blocos: [], chosen }, { gerar: async () => story, lerTexto: async () => ["Vidro certo"] });
      rmSync(derivada.path, { force: true });
      return derivada;
    };
    expect(temPaleta(await derivar(daReferencia.artes[0]!))).toBe(false);
    expect(temPaleta(await derivar(daCasa.artes[0]!))).toBe(true);
  });
});

describe("paleta da ocasião", () => {
  async function gerarComPaleta(ocasiao: Brief["ocasiao"]) {
    const prompts: string[] = [];
    const vermelha = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#D02020" } }).jpeg().toBuffer();
    const naData = (n: number): Conceito => ({ ...conceito(n), paleta: "ocasiao" });
    const daOcasiao: TresConceitos = [naData(1), naData(2), naData(3)];
    const artes = await generate3Arts(
      { postId: 990_006, brief: { ...brief, ocasiao }, formato: "feed", headline: "Vidro certo", blocos: [], referencias: [], anexos: [] },
      { dirigir: async () => daOcasiao, gerar: async (p) => (prompts.push(p.prompt), vermelha), lerTexto: async () => ["Vidro certo"] },
    );
    for (const a of artes) rmSync(a.path, { force: true });
    return { artes, prompts };
  }

  test("o diretor pede a paleta da data, e só a data comemorativa a recebe; o resto volta à família teal e ao gate de paleta", async () => {
    for (const ocasiao of [undefined, "aviso"] as const) {
      const { artes, prompts } = await gerarComPaleta(ocasiao);
      expect(artes.map((a) => a.conceito?.paleta)).toEqual(["marca", "marca", "marca"]);
      expect(prompts.every((p) => p.includes(politicaDaMarca("marca")))).toBe(true);
      expect(artes.every((a) => a.problemas.some((p) => p.regra === "§4.1 paleta"))).toBe(true);
    }

    const { artes, prompts } = await gerarComPaleta("data-comemorativa");
    expect(artes.map((a) => a.conceito?.paleta)).toEqual(["ocasiao", "ocasiao", "ocasiao"]);
    expect(prompts.every((p) => p.includes(politicaDaMarca("ocasiao")))).toBe(true);
    expect(artes.some((a) => a.problemas.some((p) => p.regra === "§4.1 paleta"))).toBe(false);
  });
});

describe("conferência do texto da arte", () => {
  type Pedido = Parameters<IaDaArte["gerar"]>[0];
  const CORES = { primeira: "#D02020", segunda: "#F0EFEA" } as const;

  /** A IA falsa: a primeira tentativa de cada variação sai vermelha, a refação sai off-white, e cada uma tem a leitura dada. */
  async function gerarComLeituras(leituras: { primeira: string[]; segunda: string[] }) {
    const pedidos: Pedido[] = [];
    const lidas = new Map<Uint8Array, string[]>();
    const cenas = {
      primeira: await sharp({ create: { width: 1080, height: 1350, channels: 3, background: CORES.primeira } }).jpeg().toBuffer(),
      segunda: await sharp({ create: { width: 1080, height: 1350, channels: 3, background: CORES.segunda } }).jpeg().toBuffer(),
    };
    const ia: IaDaArte = {
      dirigir: async () => tres(),
      gerar: async (pedido) => {
        pedidos.push(pedido);
        const vez = pedido.prompt.includes("SPELLING CHECK") ? "segunda" : "primeira";
        const cena = Buffer.from(cenas[vez]);
        lidas.set(cena, leituras[vez]);
        return cena;
      },
      lerTexto: async (jpeg) => lidas.get(jpeg) ?? [],
    };
    const artes = await generate3Arts({ postId: 990_003, brief, formato: "feed", headline: "Vidro certo", apoio: "Sem erro de grafia", blocos: [], referencias: [], anexos: [] }, ia);
    const vermelhas = await Promise.all(artes.map(async (a) => (await sharp(a.path).stats()).channels[0]!.mean > 150 && (await sharp(a.path).stats()).channels[1]!.mean < 150));
    for (const a of artes) rmSync(a.path, { force: true });
    const doTexto = artes.map((a) => a.problemas.filter((p) => p.regra === REGRA_DO_TEXTO).map((p) => p.detalhe));
    return { pedidos, doTexto, vermelhas };
  }

  test("o texto certo na primeira não refaz a arte", async () => {
    const { pedidos, doTexto } = await gerarComLeituras({ primeira: ["VIDRO CERTO", "Sem erro de grafia."], segunda: [] });
    expect(pedidos).toHaveLength(3);
    expect(doTexto).toEqual([[], [], []]);
  });

  test("o texto errado refaz a arte uma vez, com o erro no prompt, e a refação certa fica sem aviso", async () => {
    const { pedidos, doTexto, vermelhas } = await gerarComLeituras({ primeira: ["Vidor certo", "Sem erro de grafia"], segunda: ["Vidro certo", "Sem erro de grafia"] });
    expect(pedidos).toHaveLength(6);
    expect(pedidos.filter((p) => p.prompt.includes('wrote "Vidor" instead of "Vidro"'))).toHaveLength(3);
    expect(doTexto).toEqual([[], [], []]);
    expect(vermelhas).toEqual([false, false, false]);
  });

  test("o texto errado duas vezes refaz uma vez só, fica a arte que errou menos e a variação leva o aviso com a palavra", async () => {
    const { pedidos, doTexto, vermelhas } = await gerarComLeituras({
      primeira: ["Vidor certo", "Sem erro de grafia"],
      segunda: ["Vidor serto", "Sem erro de grafia", "Promoção"],
    });
    expect(pedidos).toHaveLength(6);
    expect(vermelhas).toEqual([true, true, true]);
    expect(doTexto).toEqual(Array(3).fill(['Na arte, saiu "Vidor" no lugar de "Vidro".']));
  });

  test("sem a leitura, a arte segue sem refação e com o aviso de que o texto não foi conferido", async () => {
    const cena = await sharp({ create: { width: 1080, height: 1920, channels: 3, background: "#F0EFEA" } }).jpeg().toBuffer();
    let geradas = 0;
    const chosen: ArtVariant = { variant: 1, ancora: null, path: "base.jpg", problemas: [] };
    const story = await deriveStory({ postId: 990_004, brief, headline: "Vidro certo", blocos: [], chosen }, {
      gerar: async () => (geradas++, cena),
      lerTexto: async () => {
        throw new Error("visão fora do ar");
      },
    });
    rmSync(story.path, { force: true });
    expect(geradas).toBe(1);
    expect(story.problemas.filter((p) => p.regra === REGRA_DO_TEXTO).map((p) => p.severidade)).toEqual(["aviso"]);
  });
});

describe("story derivada", () => {
  type Pedido = Parameters<IaDaArte["gerar"]>[0];
  const chosen: ArtVariant = { variant: 2, ancora: null, path: "data/arts/escolhida.jpg", problemas: [] };

  async function derivar(lidos: string[][]) {
    const pedidos: Pedido[] = [];
    const story = await sharp({ create: { width: 1080, height: 1920, channels: 3, background: "#F0EFEA" } }).jpeg().toBuffer();
    const r = await deriveStory(
      { postId: 990_003, brief, headline: "Vidro certo", apoio: "Espessura por aplicação", blocos: [], chosen },
      { gerar: async (p) => (pedidos.push(p), story), lerTexto: async () => lidos.shift() ?? [] },
    );
    rmSync(r.path, { force: true });
    return { ...r, pedidos };
  }

  test("pede uma geração só, em 9:16, a partir da arte escolhida, com as áreas seguras e o mesmo texto do feed", async () => {
    const { pedidos, problemas } = await derivar([["Vidro certo", "Espessura por aplicação"]]);

    expect(pedidos).toHaveLength(1);
    const [pedido] = pedidos;
    expect(pedido).toMatchObject({ formato: "stories", base: chosen.path });
    expect(pedido!.prompt).toContain("9:16");
    expect(pedido!.prompt).toContain("top 250px and the bottom 340px");
    expect(pedido!.prompt).toContain("between y=250 and y=1580");
    expect(pedido!.prompt).toContain("Do NOT paste the feed image inside the story");
    expect(pedido!.prompt).toContain('Headline: "Vidro certo"');
    expect(pedido!.prompt).toContain('Support line: "Espessura por aplicação"');
    expect(problemas.filter((p) => p.regra === REGRA_DO_TEXTO)).toEqual([]);
  });

  test("passa pela conferência do texto: a linha de apoio errada faz refazer uma vez", async () => {
    const { pedidos, problemas } = await derivar([["Vidro certo", "Espesura por aplicação"], ["Vidro certo", "Espesura por aplicação"]]);

    expect(pedidos).toHaveLength(2);
    expect(pedidos[1]!.prompt).toContain('wrote "Espesura" instead of "Espessura"');
    expect(problemas.map((p) => p.regra)).toContain(REGRA_DO_TEXTO);
  });
});
