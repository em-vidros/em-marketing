import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { promptDaCenaDoEstudio } from "../domain/art/prompt";
import { naTravaDaFila } from "../domain/scheduler";
import type { Arquivos } from "./arquivos";
import { q, type Banco } from "./banco";
import { camadasIniciais, type Ajustes, type Camada, type Formato, type Plano } from "./camadas";
import { camadasDaArte, pedidoEmTexto, temaDaCena, type PedidoDeArte } from "./campos";
import { fotoEmCirculo } from "./foto";
import type { Ia } from "./ia";
import { ancoraParaGerar, escolherReferencias, listarReferencias } from "./referencias";
import { areasDosElementos, camadasDosElementos, remendar } from "./separar";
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
const PEDIDO_DE_IMAGEM = /^Post [0-9]+, (variação [0-9]+|story): /;

/**
 * Uma arte aberta de uma imagem de post tem o texto e o logo desenhados na cena. Enquanto ninguém mexeu nela,
 * o editor pede para separar esses elementos em camadas. Separada ou editada, `atualizadaEm` muda e ela sai daqui.
 */
export const separavel = (arte: Pick<Arte, "pedido" | "camadas" | "criadaEm" | "atualizadaEm">) =>
  PEDIDO_DE_IMAGEM.test(arte.pedido) && arte.camadas.length === 0 && arte.atualizadaEm.getTime() === arte.criadaEm.getTime();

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

/** O pedido não dá para atender como veio: a mensagem é para a pessoa ler. */
export class PedidoInvalido extends Error {}

interface NovaArte {
  /** O texto que fica em `artes.pedido`. */
  pedido: string;
  /** O que o diretor de arte lê para decidir o conceito da cena. */
  paraODiretor: string;
  formato: Formato;
  criadaPor: string;
  /** As camadas de partida, depois que a cena existe. */
  camadas: (plano: Plano) => Camada[] | Promise<Camada[]>;
}

/** Escolhe as referências, pede o conceito ao diretor de arte, gera a cena e grava a arte com as camadas de partida. */
async function gerarArte({ banco, ia, arquivos }: Estudio, nova: NovaArte): Promise<Arte> {
  const ativas = await listarReferencias(banco);
  const recentes = await banco.select({ referencias: artes.referencias }).from(artes).orderBy(desc(artes.criadaEm)).limit(ARTES_QUE_A_ROTACAO_OLHA);
  const escolhidas = escolherReferencias({ ativas, recentes: recentes.map((a) => a.referencias) }).slice(0, REFERENCIAS_POR_ARTE);

  const ancoras = await Promise.all(escolhidas.map((r) => ancoraParaGerar(arquivos, { origem: "biblioteca", id: r.id, arquivo: r.arquivo, leitura: r.leitura })));
  const { conceito, plano } = await ia.dirigirCena({ alvo: "cena", pedido: nova.paraODiretor, formato: nova.formato, ancoras: ancoras.filter((a) => a !== null) });
  const cena = await arquivos.salvar(await ia.gerarCena(promptDaCenaDoEstudio(conceito.cena, nova.formato), nova.formato), "jpg");

  const [arte] = await banco
    .insert(artes)
    .values({
      pedido: nova.pedido,
      formato: nova.formato,
      cena,
      promptDaCena: conceito.cena,
      referencias: escolhidas.map((r) => r.id),
      camadas: await nova.camadas(plano),
      criadaPor: nova.criadaPor,
    })
    .returning();
  return arte!;
}

/** Uma arte do estúdio a partir do pedido em texto: o diretor de arte decide a cena, o título e o apoio. */
export const criarArte = (estudio: Estudio, pedido: { texto: string; formato: Formato; criadaPor: string }): Promise<Arte> =>
  gerarArte(estudio, {
    pedido: pedido.texto,
    paraODiretor: pedido.texto,
    formato: pedido.formato,
    criadaPor: pedido.criadaPor,
    camadas: (plano) => camadasIniciais(pedido.formato, plano),
  });

/**
 * Um convite ou uma arte de aniversário: o modelo de imagem gera só a cena, e cada campo entra como camada de texto,
 * com o texto como a pessoa escreveu. É o mesmo caminho de criarArte, com outras camadas de partida.
 */
export async function criarArteComCampos(estudio: Estudio, { formato, criadaPor, ...pedido }: PedidoDeArte & { formato: Formato; criadaPor: string }): Promise<Arte> {
  const origem = pedido.tipo === "aniversario" ? pedido.campos.foto : undefined;
  // A foto é conferida e recortada antes de gastar a geração: uma que sumiu ou não abre não pode deixar a arte pela metade.
  const foto = origem ? await circuloDaFoto(estudio.arquivos, origem) : undefined;
  return gerarArte(estudio, {
    pedido: pedidoEmTexto(pedido),
    paraODiretor: temaDaCena(pedido),
    formato,
    criadaPor,
    camadas: async (plano) => camadasDaArte(pedido, formato, { fundoEscuro: plano.fundoEscuro, foto: foto && (await estudio.arquivos.salvar(foto, "png")) }),
  });
}

async function circuloDaFoto(arquivos: Arquivos, chave: string): Promise<Uint8Array> {
  const bytes = await arquivos.ler(chave);
  if (!bytes) throw new PedidoInvalido("A foto não está mais no armazenamento. Envie de novo.");
  return fotoEmCirculo(bytes).catch(() => {
    throw new PedidoInvalido("Não deu para ler a foto. Confira se o arquivo não está corrompido.");
  });
}

/**
 * Uma imagem pronta, como a arte de um post, vira arte do editor: a imagem é a cena e as camadas começam vazias.
 * O pedido identifica a origem, então abrir a mesma imagem de novo devolve a arte que já existe, com as edições.
 */
export async function arteDaImagem(
  { banco, arquivos }: Pick<Estudio, "banco" | "arquivos">,
  origem: { pedido: string; promptDaCena: string; formato: Formato; criadaPor: string; bytes: () => Promise<Uint8Array> },
): Promise<Arte> {
  const [existente] = await banco.select().from(artes).where(eq(artes.pedido, origem.pedido)).limit(1);
  if (existente) return existente;
  const cena = await arquivos.salvar(await origem.bytes(), "jpg");
  const { pedido, promptDaCena, formato, criadaPor } = origem;
  const [arte] = await banco.insert(artes).values({ pedido, formato, cena, promptDaCena, referencias: [], camadas: [], criadaPor }).returning();
  return arte!;
}

export type Edicao = { camadas: Camada[]; ajustes: Ajustes };

/** A arte ainda está na versão `base`. O banco guarda microssegundos e a Date do JS só milissegundos, por isso trunca. */
const naVersao = (base: Date) => sql`date_trunc('milliseconds', ${artes.atualizadaEm}) = ${base.toISOString()}::timestamptz`;

/**
 * A versão que toda gravação deixa: o relógio do banco, ou um milissegundo depois da atual quando ele não andou.
 * Com o relógio do servidor, duas gravações no mesmo milissegundo davam a mesma versão e o 409 não pegava a segunda.
 */
const proximaVersao = sql`greatest(date_trunc('milliseconds', now()), date_trunc('milliseconds', ${artes.atualizadaEm}) + interval '1 millisecond')`;

/**
 * Grava a edição. Com `base`, a versão que a pessoa estava editando, só grava se ninguém gravou
 * outra depois dela: duas pessoas na mesma arte não apagam o trabalho uma da outra em silêncio.
 */
export async function gravarEdicao(banco: Banco, id: string, edicao: Edicao, base?: Date): Promise<{ arte: Arte } | { conflito: Arte } | null> {
  const [arte] = await banco
    .update(artes)
    .set({ ...edicao, atualizadaEm: proximaVersao })
    .where(and(eq(artes.id, id), base && naVersao(base)))
    .returning();
  if (arte) return { arte };
  const atual = await pegarArte(banco, id);
  return atual ? { conflito: atual } : null;
}

/**
 * Tira o texto e o logo de dentro da cena e devolve cada um como camada. Lê os elementos, apaga as áreas deles
 * com o modelo de imagem e grava a cena limpa. Se a leitura não acha nada, só marca a arte como separada.
 */
export async function separarElementos({ banco, ia, arquivos }: Estudio, id: string): Promise<Arte | null> {
  const atual = await pegarArte(banco, id);
  if (!atual) return null;
  if (!separavel(atual)) return atual;
  const original = await arquivos.ler(atual.cena);
  if (!original) throw new Error("A imagem desta arte sumiu do armazenamento.");
  const elementos = await ia.lerElementos(original, atual.formato);
  const areas = areasDosElementos(elementos, atual.formato);
  const cena = areas.length ? await arquivos.salvar(await remendar(original, await ia.apagarAreas(original, atual.formato, areas), areas, atual.formato), "jpg") : atual.cena;
  const camadas = camadasDosElementos(elementos, atual.formato);
  const [arte] = await banco
    .update(artes)
    .set({ cena, camadas, atualizadaEm: proximaVersao })
    .where(and(eq(artes.id, id), naVersao(atual.atualizadaEm)))
    .returning();
  return arte ?? (await pegarArte(banco, id));
}

/** O botão "Nova cena": gera outra cena com o mesmo prompt e mantém as camadas. */
export async function novaCena({ banco, ia, arquivos }: Estudio, id: string): Promise<Arte | null> {
  const atual = await pegarArte(banco, id);
  if (!atual) return null;
  const cena = await arquivos.salvar(await ia.gerarCena(promptDaCenaDoEstudio(atual.promptDaCena, atual.formato), atual.formato), "jpg");
  const [arte] = await banco.update(artes).set({ cena, atualizadaEm: proximaVersao }).where(eq(artes.id, id)).returning();
  return arte!;
}

/**
 * Apaga a arte e devolve a linha inteira, que POST /api/artes/:id/restaurar aceita de volta. Uma arte agendada ou publicada
 * fica: a fila e o calendário apontam para ela. Os arquivos da cena e das imagens ficam no armazenamento, para o desfazer.
 */
export async function apagarArte(banco: Banco, id: string): Promise<{ arte: Arte } | { ocupada: string } | null> {
  const arte = await pegarArte(banco, id);
  if (!arte) return null;
  // Dentro da trava só `q` fala com o banco: uma consulta do drizzle esperaria a transação acabar.
  return naTravaDaFila(async () => {
    const emUso = await q`SELECT 1 FROM queue WHERE arte_id = ${id} AND status IN ('pending', 'publishing')
      UNION ALL SELECT 1 FROM publicacoes WHERE arte_id = ${id} LIMIT 1`;
    if (emUso.length) return { ocupada: "Esta arte está agendada ou já foi publicada. Cancele o agendamento antes de apagar." };
    const apagadas = await q`DELETE FROM artes WHERE id = ${id}::uuid RETURNING id`;
    return apagadas.length ? { arte } : null;
  });
}

/** Desfaz apagarArte. Restaurar duas vezes dá no mesmo: a arte que já voltou não é gravada de novo. */
export async function restaurarArte(banco: Banco, arte: Arte): Promise<Arte> {
  await banco.insert(artes).values(arte).onConflictDoNothing();
  return (await pegarArte(banco, arte.id))!;
}
