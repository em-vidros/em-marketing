import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Arquivos } from "./arquivos";
import type { Banco } from "./banco";
import { camadasIniciais, type Ajustes, type Camada, type Formato } from "./camadas";
import { decomporArte } from "./decompor";
import type { Ia } from "./ia";
import { escolherReferencias, listarReferencias } from "./referencias";
import { artes, type Arte } from "./schema";

export interface Estudio {
  banco: Banco;
  ia: Ia;
  arquivos: Arquivos;
}

/** Quantas referências entram em cada arte, e quantas artes recentes a escolha evita repetir. */
const REFERENCIAS_POR_ARTE = 3;
const ARTES_QUE_A_ROTACAO_OLHA = 5;

export const listarArtes = (banco: Banco) => banco.select().from(artes).orderBy(desc(artes.criadaEm)).limit(50);

/**
 * O pedido da arte que nasce de uma imagem de post (arteDaImagem). É a chave que reabre a mesma arte,
 * então o texto não pode mudar: as artes já abertas no editor guardam este formato.
 */
export const pedidoDaImagem = (i: { postId: number; variante: number | null; path: string }) =>
  i.variante === null ? `Post ${i.postId}, story: ${i.path}` : `Post ${i.postId}, variação ${i.variante}: ${i.path}`;

/** As artes criadas direto no estúdio, sem as que nasceram de uma imagem de post: essas a Biblioteca já mostra pela imagem. */
export const artesDoEstudio = (banco: Banco) =>
  banco
    .select()
    .from(artes)
    .where(sql`${artes.pedido} !~ '^Post [0-9]+, (variação [0-9]+|story): '`)
    .orderBy(desc(artes.criadaEm));

/** O que o calendário e a fila mostram de uma arte. */
export interface ResumoDaArte {
  id: string;
  /** A primeira camada de texto, que é o título impresso na arte; sem texto, o pedido. */
  titulo: string;
  /** O PNG da arte como está agora, com a versão na query como em apiArtes.png. */
  capa: string;
  formato: Formato;
}

export function resumoDaArte(arte: Arte): ResumoDaArte {
  const texto = arte.camadas.find((c): c is Extract<Camada, { tipo: "texto" }> => c.tipo === "texto");
  return { id: arte.id, titulo: texto?.texto ?? arte.pedido, capa: `/api/artes/${arte.id}/png?v=${arte.atualizadaEm.getTime()}`, formato: arte.formato };
}

export async function resumosDasArtes(banco: Banco, ids: readonly string[]): Promise<Map<string, ResumoDaArte>> {
  if (ids.length === 0) return new Map();
  const achadas = await banco.select().from(artes).where(inArray(artes.id, [...ids]));
  return new Map(achadas.map((a) => [a.id, resumoDaArte(a)]));
}

export async function pegarArte(banco: Banco, id: string): Promise<Arte | null> {
  const [arte] = await banco.select().from(artes).where(eq(artes.id, id));
  return arte ?? null;
}

/** Escolhe as referências, pede o plano, gera a cena e grava a arte com as camadas de partida. */
export async function criarArte({ banco, ia, arquivos }: Estudio, pedido: { texto: string; formato: Formato; criadaPor: string }): Promise<Arte> {
  const ativas = await listarReferencias(banco);
  const recentes = await banco.select({ referencias: artes.referencias }).from(artes).orderBy(desc(artes.criadaEm)).limit(ARTES_QUE_A_ROTACAO_OLHA);
  const escolhidas = escolherReferencias(
    ativas.map((r) => r.id),
    recentes.map((a) => a.referencias),
    REFERENCIAS_POR_ARTE,
  );
  const leituras = escolhidas.map((id) => ativas.find((r) => r.id === id)!.leitura);
  const plano = await ia.planejarArte(pedido.texto, pedido.formato, leituras);
  const cena = await arquivos.salvar(await ia.gerarCena(plano.cena, pedido.formato), "jpg");
  const [arte] = await banco
    .insert(artes)
    .values({
      pedido: pedido.texto,
      formato: pedido.formato,
      cena,
      promptDaCena: plano.cena,
      referencias: escolhidas,
      camadas: camadasIniciais(pedido.formato, plano),
      criadaPor: pedido.criadaPor,
    })
    .returning();
  return arte!;
}

/**
 * Uma imagem pronta, como a arte de um post, vira arte do editor. O texto e o logo pintados nela viram camadas
 * editáveis sobre a cena limpa (decomporArte). Se a separação falhar, a imagem abre inteira como cena, sem camadas.
 * O pedido identifica a origem, então abrir a mesma imagem de novo devolve a arte que já existe, com as edições.
 * Uma arte que nunca foi separada e ninguém mexeu, de antes da separação ou de uma tentativa que falhou, é separada agora.
 */
export async function arteDaImagem(
  { banco, arquivos, ia }: Estudio,
  origem: { pedido: string; promptDaCena: string; formato: Formato; criadaPor: string; bytes: () => Promise<Uint8Array> },
): Promise<Arte> {
  const [existente] = await banco.select().from(artes).where(eq(artes.pedido, origem.pedido)).limit(1);
  const intocada = (a: Arte) => !a.separadaEm && a.camadas.length === 0 && a.atualizadaEm.getTime() === a.criadaEm.getTime();
  if (existente && !intocada(existente)) return existente;

  const original = await origem.bytes();
  const separada = await decomporArte(ia, original, origem.formato).catch((erro: unknown) => {
    console.error("arteDaImagem: a imagem abre sem camadas porque a separação falhou", origem.pedido, erro);
    return null;
  });
  if (existente && !separada) return existente;
  const cena = await arquivos.salvar(separada?.cena ?? original, "jpg");
  const valores = { cena, camadas: separada?.camadas ?? [], separadaEm: separada && new Date() };
  if (existente) {
    const [arte] = await banco.update(artes).set({ ...valores, atualizadaEm: new Date() }).where(eq(artes.id, existente.id)).returning();
    return arte!;
  }
  const { pedido, promptDaCena, formato, criadaPor } = origem;
  const [arte] = await banco.insert(artes).values({ pedido, formato, promptDaCena, referencias: [], criadaPor, ...valores }).returning();
  return arte!;
}

export type Edicao = { camadas: Camada[]; ajustes: Ajustes };

/**
 * Grava a edição. Com `base`, a versão que a pessoa estava editando, só grava se ninguém gravou
 * outra depois dela: duas pessoas na mesma arte não apagam o trabalho uma da outra em silêncio.
 * O banco guarda microssegundos e a API devolve milissegundos, por isso a comparação trunca.
 */
export async function gravarEdicao(banco: Banco, id: string, edicao: Edicao, base?: Date): Promise<{ arte: Arte } | { conflito: Arte } | null> {
  const mesmaVersao = base ? sql`date_trunc('milliseconds', ${artes.atualizadaEm}) = ${base.toISOString()}::timestamptz` : undefined;
  const [arte] = await banco.update(artes).set({ ...edicao, atualizadaEm: new Date() }).where(and(eq(artes.id, id), mesmaVersao)).returning();
  if (arte) return { arte };
  const atual = await pegarArte(banco, id);
  return atual ? { conflito: atual } : null;
}

/** O botão "Nova cena": gera outra cena com o mesmo prompt e mantém as camadas. */
export async function novaCena({ banco, ia, arquivos }: Estudio, id: string): Promise<Arte | null> {
  const atual = await pegarArte(banco, id);
  if (!atual) return null;
  const cena = await arquivos.salvar(await ia.gerarCena(atual.promptDaCena, atual.formato), "jpg");
  const [arte] = await banco.update(artes).set({ cena, atualizadaEm: new Date() }).where(eq(artes.id, id)).returning();
  return arte!;
}
