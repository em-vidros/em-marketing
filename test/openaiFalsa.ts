import { spyOn } from "bun:test";
import sharp from "sharp";

/** O tipo de cada chamada que o fluxo de post faz à OpenAI, pelo corpo do pedido. */
export type Chamada = "brief" | "headline" | "legenda" | "leitura" | "conceitos" | "imagem";

/** Uma resposta da Responses API com só um texto. */
const resposta = (texto: string) => ({
  id: `resp_${crypto.randomUUID()}`,
  object: "response",
  status: "completed",
  output: [{ id: "msg_teste", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: texto, annotations: [] }] }],
  usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } },
});

export const BRIEF_FALSO = {
  pilar: "AUTORIDADE",
  tema: "vidro temperado x comum",
  angulo: "quebra segura",
  data: null,
  publico: null,
  ocasiao: null,
  precisa_foto_real: false,
  formato: "feed",
  direcao: null,
  alternativa_tipografica: null,
};

export const HEADLINE_FALSA = "O temperado quebra em grãos";

/** Os conceitos que o diretor de arte falso devolve, um por variação, sem rótulos para a conferência só achar a headline. */
export const CONCEITOS_FALSOS = [1, 2, 3].map((n) => ({
  resumo: `Conceito ${n} do diretor de arte.`,
  cena: `hero element ${n}, lit from the left`,
  tipografia: `headline set ${n}`,
  rotulos: [],
  logo: "inferior-direito",
  paleta: "marca",
  lugares: [],
}));
export const LEGENDA_FALSA = "O temperado quebra em grãos.\n\nÉ cinco vezes mais resistente.\nNão corta quem está perto.\n\nPeça o orçamento pelo direct.\n\n#EMVidros #vidrotemperado";

const cenaTeal = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#2F646A" } }).png().toBuffer();

export interface OpcoesDaFalsa {
  brief?: object;
  /** Espera de cada chamada, em ms. `imagem` recebe a ordem do pedido, para as artes terminarem em tempos diferentes. */
  espera?: Partial<Record<Chamada, number | ((n: number) => number)>>;
  /** A imagem que o modelo devolve, no tamanho pedido. Teal liso quando não vem. */
  imagem?: (largura: number, altura: number) => Promise<Buffer>;
  /** Os 3 conceitos do diretor de arte. CONCEITOS_FALSOS quando não vem. */
  conceitos?: readonly object[];
}

/** O tamanho que o pedido de imagem pediu e as imagens que foram junto, na ordem: JSON na geração, multipart na edição. */
async function lerPedidoDeImagem(pedido: Request): Promise<{ tamanho: [number, number]; imagens: Uint8Array[] }> {
  if (!pedido.headers.get("content-type")?.startsWith("multipart/")) return { tamanho: medidas(String((await pedido.json()).size)), imagens: [] };
  const form = await pedido.formData();
  const valores: unknown[] = [...new Set(form.keys())].filter((campo) => campo.startsWith("image")).flatMap((campo) => form.getAll(campo));
  const arquivos = valores.filter((v) => v instanceof Blob);

  return { tamanho: medidas(String(form.get("size"))), imagens: await Promise.all(arquivos.map(async (f) => new Uint8Array(await f.arrayBuffer()))) };
}

function medidas(tamanho: string): [number, number] {
  const [largura = 0, altura = 0] = tamanho.split("x").map(Number);
  return [largura, altura];
}

/**
 * A OpenAI falsa do fluxo de post: responde brief, headline, legenda, conceitos do diretor de arte, leitura do texto da
 * arte e imagem, conta cada chamada e guarda o corpo, com as imagens que foram junto em cada pedido de imagem. O cliente da OpenAI recusa chave vazia, então a chave é falsa; um pedido que não é do
 * fluxo falha o teste em vez de sair para a rede.
 */
export async function openaiFalsa({ brief = BRIEF_FALSO, espera = {}, imagem = cenaTeal, conceitos = CONCEITOS_FALSOS }: OpcoesDaFalsa = {}) {
  const original = globalThis.fetch;
  const chave = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "sk-teste-nunca-chega-na-openai";
  const chamadas: { tipo: Chamada; corpo: { instructions?: string; input?: unknown; prompt_cache_key?: string; imagens?: Uint8Array[] } }[] = [];
  const esperar = async (tipo: Chamada) => {
    const n = chamadas.filter((c) => c.tipo === tipo).length;
    const e = espera[tipo];
    const ms = typeof e === "function" ? e(n) : (e ?? 0);
    if (ms) await Bun.sleep(ms);
  };

  const rede = spyOn(globalThis, "fetch").mockImplementation((async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(entrada instanceof Request ? entrada.url : entrada);
    if (url.hostname !== "api.openai.com") return original(entrada, init);
    if (url.pathname.startsWith("/v1/images/")) {
      const { tamanho, imagens } = await lerPedidoDeImagem(new Request(url, init));
      chamadas.push({ tipo: "imagem", corpo: { imagens } });
      await esperar("imagem");
      return Response.json({ data: [{ b64_json: (await imagem(...tamanho)).toString("base64") }] });
    }
    if (url.pathname !== "/v1/responses") throw new Error(`O teste tentou chamar a OpenAI de verdade: ${url.pathname}`);
    const corpo = JSON.parse(String(init?.body));
    const formato = corpo.text?.format?.name;
    const entradaTexto = typeof corpo.input === "string" ? corpo.input : "";
    const tipo: Chamada | null =
      formato === "texto_lido" ? "leitura" : formato === "brief" ? "brief" : formato === "conceitos" ? "conceitos" : entradaTexto.includes("DENTRO da arte") ? "headline" : entradaTexto.includes("Escreva a legenda") ? "legenda" : null;
    if (!tipo) throw new Error(`O teste tentou chamar a OpenAI de verdade: ${entradaTexto.slice(0, 80)}`);
    chamadas.push({ tipo, corpo });
    await esperar(tipo);
    const texto = {
      leitura: JSON.stringify({ textos: [HEADLINE_FALSA] }),
      brief: JSON.stringify(brief),
      headline: JSON.stringify({ headline: HEADLINE_FALSA, apoio: "" }),
      legenda: LEGENDA_FALSA,
      conceitos: JSON.stringify({ variacao_1: conceitos[0], variacao_2: conceitos[1], variacao_3: conceitos[2] }),
      imagem: "",
    }[tipo];
    return Response.json(resposta(texto));
  }) as typeof fetch);

  return {
    chamadas,
    contar: (tipo: Chamada) => chamadas.filter((c) => c.tipo === tipo).length,
    restaurar() {
      rede.mockRestore();
      if (chave === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = chave;
    },
  };
}
