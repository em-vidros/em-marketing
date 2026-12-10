// O teste contra o ChatGPT: 10 pedidos, a variação 1 do app contra a imagem única do ChatGPT, julgadas às cegas.
//
// Uso:
//   bun scripts/contra-o-chatgpt.ts preparar
//   bun scripts/contra-o-chatgpt.ts gerar [--teto 2] [--so 1,4] [--qualidade high|xhigh] [--sim]
//   bun scripts/contra-o-chatgpt.ts pares [--semente N]
// Todos aceitam --pasta <dir>; o padrão é ~/contra-o-chatgpt, fora do repositório. Rodar de novo converge:
// `preparar` mantém as âncoras salvas, `gerar` pula o pedido que já tem arte e `pares` reaproveita a semente da chave.
// Só `gerar` gasta crédito da OpenAI, e nenhuma imagem começa se passar do teto somado em gasto.json, entre rodadas.
import { existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { z } from "zod";
import { dirigirArte } from "../src/domain/art/conceito";
import {
  cabeNoTeto,
  custoAcumulado,
  estimativaDoPedido,
  ladoDoNosso,
  LivroDeCustos,
  numeroDoPedido,
  PEDIDOS_DO_DUELO,
  roteiroDoChatgpt,
  type Lado,
  type LinhaDeCusto,
} from "../src/domain/art/duelo";
import { generateArt, lerTextoDaArte, type Qualidade } from "../src/domain/art/generate";
import { emJpeg } from "../src/domain/art/arquivo";
import { aplicarLogo } from "../src/domain/art/logo";
import { direcaoDoPost, pintarVariacao, type PedidoDeArtes, type ReferenciaParaGerar } from "../src/domain/art/pipeline";
import { chaveDe } from "../src/domain/chaves";
import { custoDe } from "../src/domain/precos";
import { usoDaResposta } from "../src/domain/uso";
import { MODELO_DE_IMAGEM, openai } from "../src/openai";
import { iniciar } from "../src/server/iniciar";
import { moldesDoAviso, referenciasParaGerar, type MOLDES_DO_AVISO } from "../src/v2/referencias";

export const ARQUIVOS = {
  ancoras: "ancoras.json",
  roteiro: "chatgpt.md",
  custos: "gasto.json",
  chave: "chave.json",
  pares: "pares",
  ancora: (numero: string, i: number) => (i === 0 ? `ancora-${numero}.jpg` : `ancoras/${numero}-${i + 1}.jpg`),
  conceitos: (numero: string) => `conceitos-${numero}.json`,
  resultado: (numero: string) => `resultado-${numero}.json`,
  nosso: (numero: string) => `nosso-${numero}.jpg`,
  chatgpt: (numero: string) => `chatgpt-${numero}.png`,
  par: (numero: string, lado: Lado) => `${numero}-${lado}.jpg`,
};

const NUMEROS = PEDIDOS_DO_DUELO.map((_, i) => numeroDoPedido(i));

/** As artes que a equipe fez no ChatGPT antes do roteiro já trazem o logo que ele desenhou: colar o oficial por cima daria dois. */
const CHATGPT_COM_LOGO = new Set(["02", "04", "09", "10"]);

const AncoraSalva = z.discriminatedUnion("origem", [
  z.object({ origem: z.literal("biblioteca"), id: z.string(), arquivo: z.string(), leitura: z.string() }),
  z.object({ origem: z.literal("molde"), caminho: z.string(), leitura: z.string() }),
]);

const AncorasSalvas = z.record(z.string(), z.array(AncoraSalva));
type AncorasSalvas = z.infer<typeof AncorasSalvas>;

const ChaveSalva = z.object({ semente: z.number().int(), nosso: z.record(z.string(), z.enum(["A", "B"])) });

/** A recusa do teto: a imagem não começou. O cliente da OpenAI a embrulha em `cause` quando ela sai do fetch. */
export class TetoAtingido extends Error {}

const dinheiro = (v: number) => `US$ ${v.toFixed(3)}`;

/** Grava num arquivo temporário e renomeia: quem lê nunca vê um arquivo pela metade. */
async function gravar(caminho: string, conteudo: string | Uint8Array) {
  const temporario = `${caminho}.${process.pid}.tmp`;
  await Bun.write(temporario, conteudo);
  await rename(temporario, caminho);
}

const gravarJson = (caminho: string, valor: unknown) => gravar(caminho, `${JSON.stringify(valor, null, 2)}\n`);

async function lerJson<T>(caminho: string, esquema: z.ZodType<T>): Promise<T | null> {
  if (!existsSync(caminho)) return null;
  return esquema.parse(await Bun.file(caminho).json());
}

export async function lerCustos(arquivo: string): Promise<LivroDeCustos> {
  return (await lerJson(arquivo, LivroDeCustos)) ?? { linhas: [] };
}

/**
 * O fetch do processo com o livro de custos: toda resposta entra em `arquivo` pelo custo medido, e uma imagem só começa
 * se o acumulado mais a estimativa dela cabe no teto. A reserva gravada antes da imagem cobre um processo que cai no meio.
 * Conta qualquer host, porque OPENAI_BASE_URL pode mandar o cliente para um proxy local.
 */
export function fetchComTeto(o: { arquivo: string; teto: number; estimativa: { imagem: number; texto: number }; rede: typeof fetch }): typeof fetch {
  return (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(entrada instanceof Request ? entrada.url : entrada);
    if (!url.protocol.startsWith("http")) return o.rede(entrada, init);

    const chamada = url.pathname.includes("/images/") ? "imagem" : "texto";
    const reserva = chamada === "imagem" ? await reservar(o) : null;
    const resposta = await o.rede(entrada, init);
    const medida = resposta.ok ? await linhaDaResposta(url.href, resposta, chamada, o.estimativa[chamada]) : null;
    await trocarReserva(o.arquivo, reserva, medida);

    return resposta;
  }) as typeof fetch;
}

async function reservar(o: { arquivo: string; teto: number; estimativa: { imagem: number } }): Promise<LinhaDeCusto> {
  const livro = await lerCustos(o.arquivo);
  const cabe = cabeNoTeto({ acumulado: custoAcumulado(livro), estimativa: o.estimativa.imagem, teto: o.teto });
  if (!cabe.cabe) throw new TetoAtingido(`Restam ${dinheiro(cabe.resta)} do teto de ${dinheiro(o.teto)}, e uma imagem custa até ${dinheiro(o.estimativa.imagem)}.`);

  const reserva: LinhaDeCusto = { id: crypto.randomUUID(), em: new Date().toISOString(), chamada: "imagem", estado: "reservada", custo: o.estimativa.imagem };
  await gravarJson(o.arquivo, { linhas: [...livro.linhas, reserva] });

  return reserva;
}

async function linhaDaResposta(url: string, resposta: Response, chamada: LinhaDeCusto["chamada"], estimativa: number): Promise<LinhaDeCusto> {
  const corpo = await resposta
    .clone()
    .json()
    .catch(() => ({}));
  const uso = usoDaResposta("Contra o ChatGPT", url, corpo, MODELO_DE_IMAGEM);
  const medido = uso.entrada > 0 || uso.saida > 0 ? custoDe(uso) : null;
  const linha = { id: crypto.randomUUID(), em: new Date().toISOString(), chamada };

  return medido === null ? { ...linha, estado: "estimada", custo: estimativa } : { ...linha, estado: "medida", custo: medido };
}

/** A resposta que voltou com erro não é cobrada: a reserva sai. A que voltou certa troca a reserva pelo custo medido. */
async function trocarReserva(arquivo: string, reserva: LinhaDeCusto | null, medida: LinhaDeCusto | null) {
  const livro = await lerCustos(arquivo);
  const linhas = [...livro.linhas.filter((l) => l.id !== reserva?.id), ...(medida ? [medida] : [])];
  await gravarJson(arquivo, { linhas });
}

/** O banco e os arquivos locais do app, nunca o Neon nem o Blob: as âncoras e a chave saem da cópia local. */
async function abrirLocal() {
  for (const nome of ["DATABASE_URL", "BLOB_READ_WRITE_TOKEN"]) {
    if (!process.env[nome]) continue;
    console.log(`${nome} ignorada: este teste usa só o banco local.`);
    delete process.env[nome];
  }
  // O banco embutido não cria a pasta pai; numa cópia nova do repositório ela ainda não existe.
  await mkdir("data", { recursive: true });

  return iniciar();
}

/**
 * Passo 1. As âncoras que o app daria a cada pedido, salvas como arquivo, e o roteiro do ChatGPT com os pedidos que ainda
 * não têm a imagem dele. O aviso ancora só no molde dele. Âncora salva fica.
 */
export async function preparar(pasta: string) {
  const { estudio } = await abrirLocal();
  await mkdir(join(pasta, "ancoras"), { recursive: true });
  const salvas = (await lerJson(join(pasta, ARQUIVOS.ancoras), AncorasSalvas)) ?? {};

  const ancoras: AncorasSalvas = {};
  for (const [i, pedido] of PEDIDOS_DO_DUELO.entries()) {
    const numero = numeroDoPedido(i);
    const jaSalvas = salvas[numero];
    const temArquivos = jaSalvas?.every((_, j) => existsSync(join(pasta, ARQUIVOS.ancora(numero, j))));
    if (jaSalvas && temArquivos) {
      ancoras[numero] = jaSalvas;
      continue;
    }

    const referencias = pedido.molde ? [await moldeParaGerar(pedido.molde)] : await referenciasParaGerar(estudio, { pilar: pedido.brief.pilar });
    const salvaveis = referencias.flatMap((r) => (r.origem === "pedido" ? [] : [r]));
    for (const [j, r] of salvaveis.entries()) await gravar(join(pasta, ARQUIVOS.ancora(numero, j)), r.imagem);
    ancoras[numero] = salvaveis.map(({ imagem: _, ...ancora }) => ancora);
  }

  const itens = NUMEROS.map((numero, i) => ({
    numero,
    pedido: PEDIDOS_DO_DUELO[i]!,
    ancora: ancoras[numero]?.length ? ARQUIVOS.ancora(numero, 0) : null,
    salvarComo: ARQUIVOS.chatgpt(numero),
  })).filter((item) => !existsSync(join(pasta, item.salvarComo)));
  await gravarJson(join(pasta, ARQUIVOS.ancoras), ancoras);
  await gravar(join(pasta, ARQUIVOS.roteiro), roteiroDoChatgpt(itens));

  console.log(`${NUMEROS.length} pedidos prontos em ${pasta}. Roteiro do ChatGPT, com os ${itens.length} que faltam: ${join(pasta, ARQUIVOS.roteiro)}`);
  for (const item of itens) console.log(`${item.numero} ${item.pedido.titulo}: ${item.ancora ?? "sem âncora, visual da casa"}`);
}

async function moldeParaGerar(caminho: (typeof MOLDES_DO_AVISO)[number]): Promise<ReferenciaParaGerar> {
  const molde = (await moldesDoAviso()).find((m) => m.origem === "molde" && m.caminho === caminho);
  if (!molde) throw new Error(`${caminho} não é um molde do aviso.`);

  return molde;
}

/** Passo 2. A variação 1 de cada pedido pelo caminho do app, dentro do teto. */
export async function gerar(pasta: string, o: { teto: number; so: string[] | null; qualidade: Qualidade; sim: boolean }) {
  const ancoras = await lerJson(join(pasta, ARQUIVOS.ancoras), AncorasSalvas);
  if (!ancoras) throw new Error(`Sem ${ARQUIVOS.ancoras} em ${pasta}. Rode o passo preparar antes.`);

  const aGerar = NUMEROS.filter((n) => (o.so ? o.so.includes(n) : !existsSync(join(pasta, ARQUIVOS.nosso(n)))));
  if (aGerar.length === 0) return console.log("Todo pedido já tem a nossa arte. Use --so para gerar de novo.");

  await abrirLocal();
  if (!(await chaveDe("openai"))) throw new Error("Sem chave da OpenAI. Conecte uma na tela de uso ou defina OPENAI_API_KEY.");

  const arquivoDeCustos = join(pasta, ARQUIVOS.custos);
  const estimativa = estimativaDoPedido(o.qualidade);
  const acumulado = custoAcumulado(await lerCustos(arquivoDeCustos));

  console.log(`${aGerar.length} pedidos em ${o.qualidade}, uma chamada de cada vez ao ${MODELO_DE_IMAGEM}.`);
  console.log(`Estimativa: ${dinheiro(estimativa.esperado * aGerar.length)} com uma imagem por pedido, até ${dinheiro(estimativa.pior * aGerar.length)} se a grafia pedir a segunda em todos.`);
  console.log(`Já gasto: ${dinheiro(acumulado)} de ${dinheiro(o.teto)}. Restam ${dinheiro(Math.max(0, o.teto - acumulado))}.`);
  if (!o.sim && !(await confirmar())) return console.log("Nada foi gerado.");

  globalThis.fetch = fetchComTeto({ arquivo: arquivoDeCustos, teto: o.teto, estimativa, rede: globalThis.fetch });
  for (const numero of aGerar) {
    const antes = custoAcumulado(await lerCustos(arquivoDeCustos));
    const cabe = cabeNoTeto({ acumulado: antes, estimativa: estimativa.pior, teto: o.teto });
    if (!cabe.cabe) return console.log(`Parei antes do ${numero}: restam ${dinheiro(cabe.resta)} do teto, e um pedido pode custar até ${dinheiro(estimativa.pior)}.`);

    try {
      await gerarUm({ pasta, numero, ancoras: ancoras[numero] ?? [], qualidade: o.qualidade, arquivoDeCustos });
    } catch (erro) {
      return console.log(`Parei no ${numero}: ${recusaDoTeto(erro)}`);
    }
  }
  console.log(`Gasto acumulado: ${dinheiro(custoAcumulado(await lerCustos(arquivoDeCustos)))} de ${dinheiro(o.teto)}.`);
}

async function confirmar(): Promise<boolean> {
  if (!process.stdin.isTTY) throw new Error("Sem terminal para perguntar. Rode de novo com --sim para confirmar o gasto.");
  const leitor = createInterface({ input: process.stdin, output: process.stdout });
  const resposta = (await leitor.question("Gerar e gastar esse crédito? [s/N] ")).trim().toLowerCase();
  leitor.close();

  return ["s", "sim", "y", "yes"].includes(resposta);
}

/** A mensagem do teto, quando foi ele que parou a chamada. Qualquer outro erro segue adiante. */
function recusaDoTeto(erro: unknown): string {
  const recusa = erro instanceof TetoAtingido ? erro : erro instanceof Error && erro.cause instanceof TetoAtingido ? erro.cause : null;
  if (!recusa) throw erro;
  return recusa.message;
}

async function gerarUm(o: { pasta: string; numero: string; ancoras: AncorasSalvas[string]; qualidade: Qualidade; arquivoDeCustos: string }) {
  const pedido = PEDIDOS_DO_DUELO[NUMEROS.indexOf(o.numero)]!;
  const referencias: ReferenciaParaGerar[] = await Promise.all(o.ancoras.map(async (a, i) => ({ ...a, imagem: await Bun.file(join(o.pasta, ARQUIVOS.ancora(o.numero, i))).bytes() })));
  const pedidoDeArtes: PedidoDeArtes = { brief: pedido.brief, formato: "feed", headline: pedido.headline, apoio: pedido.apoio, blocos: pedido.blocos ?? [], referencias, anexos: [] };
  const antes = custoAcumulado(await lerCustos(o.arquivoDeCustos));
  const inicio = performance.now();

  const conceitos = await dirigirArte(direcaoDoPost(pedidoDeArtes), await openai());
  await gravarJson(join(o.pasta, ARQUIVOS.conceitos(o.numero)), conceitos);
  const ia = { gerar: (p: Parameters<typeof generateArt>[0]) => generateArt({ ...p, qualidade: o.qualidade }), lerTexto: lerTextoDaArte };
  const pintada = await pintarVariacao({ ...pedidoDeArtes, dirigido: conceitos[0], indice: 0 }, ia);

  const custo = custoAcumulado(await lerCustos(o.arquivoDeCustos)) - antes;
  const segundos = (performance.now() - inicio) / 1000;
  const conferencia = pintada.problemas.map((p) => p.detalhe);
  await gravarJson(join(o.pasta, ARQUIVOS.resultado(o.numero)), {
    titulo: pedido.titulo,
    qualidade: o.qualidade,
    conferencia,
    rotulos: pintada.conceito.rotulos,
    custo,
    segundos,
    prompt: pintada.prompt,
  });
  await gravar(join(o.pasta, ARQUIVOS.nosso(o.numero)), pintada.jpeg);

  console.log(`${o.numero} ${pedido.titulo}: ${conferencia.length ? conferencia.join(" ") : "grafia conferida."} ${dinheiro(custo)}, ${segundos.toFixed(1)} s`);
}

/**
 * Passo 3. Cada par com a nossa arte e a do ChatGPT em A e B, na ordem que a semente sorteia, e a chave fora da pasta
 * dos pares. A imagem do ChatGPT ganha a mesma largura e o mesmo JPEG que a nossa, e o logo oficial quando veio sem logo.
 */
export async function montarPares(pasta: string, sementePedida: number | null) {
  const existe = (arquivo: string) => existsSync(join(pasta, arquivo));
  const faltamChatgpt = NUMEROS.filter((n) => !existe(ARQUIVOS.chatgpt(n)));
  const faltamNossos = NUMEROS.filter((n) => !existe(ARQUIVOS.nosso(n)));
  const prontos = NUMEROS.filter((n) => !faltamChatgpt.includes(n) && !faltamNossos.includes(n));
  const semente = sementePedida ?? (await lerJson(join(pasta, ARQUIVOS.chave), ChaveSalva))?.semente ?? Math.floor(Math.random() * 2 ** 31);

  const nosso: Record<string, Lado> = Object.fromEntries(prontos.map((n) => [n, ladoDoNosso(semente, n)]));
  const avisos = await escreverPares(pasta, nosso);
  await gravarJson(join(pasta, ARQUIVOS.chave), { semente, nosso });

  return { prontos, faltamChatgpt, faltamNossos, avisos, semente };
}

/** Monta os pares numa pasta temporária e troca a pasta inteira de uma vez. Devolve os avisos de proporção. */
async function escreverPares(pasta: string, nosso: Record<string, Lado>): Promise<string[]> {
  const temporaria = join(pasta, `${ARQUIVOS.pares}.tmp`);
  await rm(temporaria, { recursive: true, force: true });
  await mkdir(temporaria);

  const avisos: string[] = [];
  for (const [numero, lado] of Object.entries(nosso)) {
    const doChatgpt = await comoANossa(join(pasta, ARQUIVOS.chatgpt(numero)), !CHATGPT_COM_LOGO.has(numero));
    if (doChatgpt.altura !== 1350) avisos.push(`${numero}: a imagem do ChatGPT saiu com 1080x${doChatgpt.altura}, fora do 4:5, e o juiz pode perceber.`);
    await Bun.write(join(temporaria, ARQUIVOS.par(numero, lado)), await Bun.file(join(pasta, ARQUIVOS.nosso(numero))).bytes());
    await Bun.write(join(temporaria, ARQUIVOS.par(numero, lado === "A" ? "B" : "A")), doChatgpt.jpeg);
  }

  await rm(join(pasta, ARQUIVOS.pares), { recursive: true, force: true });
  await rename(temporaria, join(pasta, ARQUIVOS.pares));

  return avisos;
}

async function comoANossa(caminho: string, colarLogo: boolean) {
  const redimensionada = await sharp(await Bun.file(caminho).bytes())
    .resize({ width: 1080 })
    .png()
    .toBuffer();
  const { height } = await sharp(redimensionada).metadata();

  return { altura: height, jpeg: colarLogo ? await aplicarLogo(redimensionada, "feed") : await emJpeg(sharp(redimensionada)).toBuffer() };
}

const QUALIDADES_DO_DUELO = ["high", "xhigh"] as const satisfies readonly Qualidade[];
const ehQualidadeDoDuelo = (q: string): q is (typeof QUALIDADES_DO_DUELO)[number] => (QUALIDADES_DO_DUELO as readonly string[]).includes(q);

const USO = "Uso: bun scripts/contra-o-chatgpt.ts preparar | gerar [--teto 2] [--so 1,4] [--qualidade high|xhigh] [--sim] | pares [--semente N]  (todos: --pasta <dir>)";

function lerOpcoes(argumentos: string[]) {
  const { values, positionals } = parseArgs({
    args: argumentos,
    allowPositionals: true,
    options: { pasta: { type: "string" }, teto: { type: "string" }, so: { type: "string" }, qualidade: { type: "string" }, sim: { type: "boolean" }, semente: { type: "string" } },
  });

  const teto = Number(values.teto ?? "2");
  const so = values.so?.split(",").map((n) => numeroDoPedido(Number(n) - 1)) ?? null;
  const qualidade = values.qualidade ?? "high";
  const semente = values.semente === undefined ? null : Number(values.semente);

  const valido = positionals.length === 1 && Number.isFinite(teto) && teto > 0 && (so ?? []).every((n) => NUMEROS.includes(n)) && (semente === null || Number.isInteger(semente));
  if (!valido || !ehQualidadeDoDuelo(qualidade)) throw new Error(USO);

  return { passo: positionals[0], pasta: values.pasta ?? join(homedir(), "contra-o-chatgpt"), teto, so, qualidade, sim: values.sim ?? false, semente };
}

async function principal() {
  const o = lerOpcoes(process.argv.slice(2));
  await mkdir(o.pasta, { recursive: true });
  if (o.passo === "preparar") return preparar(o.pasta);
  if (o.passo === "gerar") return gerar(o.pasta, o);
  if (o.passo !== "pares") throw new Error(USO);

  const pares = await montarPares(o.pasta, o.semente);
  console.log(`${pares.prontos.length} pares em ${join(o.pasta, ARQUIVOS.pares)}, semente ${pares.semente}. A chave está em ${join(o.pasta, ARQUIVOS.chave)}.`);
  if (pares.faltamChatgpt.length) console.log(`Falta a imagem do ChatGPT: ${pares.faltamChatgpt.map(ARQUIVOS.chatgpt).join(", ")}`);
  if (pares.faltamNossos.length) console.log(`Falta a nossa arte: ${pares.faltamNossos.map(ARQUIVOS.nosso).join(", ")}`);
  for (const aviso of pares.avisos) console.log(aviso);
}

if (import.meta.main) {
  await principal().catch((erro: unknown) => {
    console.error(erro instanceof Error ? erro.message : erro);
    process.exit(1);
  });
  process.exit(0);
}
