import { guardarImagens, primeira, utcDe, type ImagemNova } from "../db";
import { q } from "../v2/banco";
import { CONCEITO_ANTIGO, type Conceito } from "../domain/art/conceito";
import type { ArtVariant, Bloco, Brief, VersaoAnterior } from "../domain/art/pipeline";
import type { Problema } from "../domain/brand/validate";

/**
 * Máquina de estados do post de uma conversa. As invariantes do fluxo moram
 * aqui, não no prompt: a tool pergunta a `exigir` se pode rodar antes de gastar
 * geração e grava o resultado por `transicionar`, que confere de novo.
 */

export type Formato = "feed" | "stories" | "ambos";
export type MediaType = "IMAGE" | "STORIES";

/** Uma foto real do banco (§8.2) no lugar das variações geradas. */
export interface FotoReal {
  variant: number;
  foto: true;
  path: string;
  problemas: Problema[];
}

export type Arte = ArtVariant | FotoReal;

/** GLOSSARY, Texto da arte. */
export interface Headline {
  headline: string;
  apoio: string;
  blocos: Bloco[];
}

/** A peça escolhida veio da geração (tem headline) ou do banco de fotos reais (§8.2, não tem). */
export type Peca = { origem: "gerada"; headline: Headline; arte: ArtVariant } | { origem: "foto"; arte: Arte };

interface Base {
  postId: number;
  brief: Brief;
}
interface ComPeca extends Base {
  formato: Formato;
  peca: Peca;
  /** As variações geradas, a escolhida entre elas. Ficam para o usuário rever e trocar de arte. Foto real tem só a própria. */
  opcoes: Arte[];
  /** Versão 9:16 no formato "ambos". Em "stories" a própria arte já é 9:16. */
  storyPath: string | null;
}

export type EtapaPost =
  | (Base & { etapa: "brief" })
  | (Base & { etapa: "formato"; formato: Formato })
  | (Base & { etapa: "headline"; formato: Formato; headline: Headline })
  /** `legenda` vem pronta quando produzir_post a escreveu enquanto as artes renderizavam. Ela é do brief e vale para qualquer variação. */
  | (Base & { etapa: "artes"; formato: Formato; headline: Headline; artes: Arte[]; legenda?: string })
  | (ComPeca & { etapa: "escolhida" })
  | (ComPeca & { etapa: "legenda"; legenda: string });

export type Etapa = EtapaPost["etapa"];

export type Evento =
  | { tipo: "formato"; formato: Formato }
  | { tipo: "headline"; headline: Headline }
  | { tipo: "artes"; artes: ArtVariant[] }
  | { tipo: "escolha"; variante: number }
  | { tipo: "foto"; arte: FotoReal; storyPath: string | null }
  | { tipo: "story"; path: string }
  | { tipo: "legenda"; legenda: string }
  /** A arte escolhida ganhou uma versão nova; a de antes fica em `anteriores`. */
  | { tipo: "ajuste"; path: string; problemas: Problema[] }
  /** Desfaz o último ajuste: a arte e a story voltam a ser as de antes dele. */
  | { tipo: "voltar" };

export type TipoEvento = Evento["tipo"];

/** De quais etapas cada evento pode partir. */
const ORIGEM = {
  formato: ["brief", "formato", "headline"],
  headline: ["formato", "headline", "artes"],
  artes: ["headline", "artes", "escolhida", "legenda"],
  escolha: ["artes", "escolhida", "legenda"],
  foto: ["formato", "headline", "artes", "escolhida"],
  story: ["escolhida", "legenda"],
  legenda: ["artes", "escolhida", "legenda"],
  ajuste: ["escolhida", "legenda"],
  voltar: ["escolhida", "legenda"],
} as const satisfies Record<TipoEvento, readonly Etapa[]>;

export type Origem<T extends TipoEvento> = Extract<EtapaPost, { etapa: (typeof ORIGEM)[T][number] }>;

export type Permissao<P> = { ok: true; post: P } | { ok: false; motivo: string };

function naOrigem<T extends TipoEvento>(post: EtapaPost, tipo: T): post is Origem<T> {
  return (ORIGEM[tipo] as readonly Etapa[]).includes(post.etapa);
}

const formatoDe = (p: EtapaPost): Formato | null => (p.etapa === "brief" ? null : p.formato);

const precisaStory = (p: ComPeca) => p.formato === "ambos" && p.storyPath === null;

const PRONTO = "o Chefe publica com publicar_agora ou agenda com agendar_publicacao, com aprovação humana";

/** O que o fluxo pede agora. Vai para o modelo nas recusas e no resumo do estado. */
export function proximoPasso(p: EtapaPost): string {
  switch (p.etapa) {
    case "brief":
      return "confirmar o brief e chamar definir_formato";
    case "formato":
      return p.brief.precisaFotoReal ? "buscar_fotos e depois usar_foto (§8.2)" : "definir_headline";
    case "headline":
      return "gerar_3_artes";
    case "artes":
      return "escolher_arte";
    case "escolhida":
      if (p.formato === "stories") return PRONTO;
      return precisaStory(p) && p.peca.origem === "gerada" ? "derivar_story e depois escrever_legenda" : "escrever_legenda";
    case "legenda":
      return precisaStory(p) ? "derivar_story" : PRONTO;
  }
}

export function exigir<T extends TipoEvento>(post: EtapaPost | null, tipo: T): Permissao<Origem<T>> {
  const nao = (motivo: string) => ({ ok: false as const, motivo });
  if (!post) return nao("Não há post em andamento nesta conversa. Chame montar_brief primeiro.");
  const formato = formatoDe(post);

  switch (tipo) {
    case "headline":
    case "foto":
      if (!formato) return nao("Invariante 1: o formato não foi definido. Chame definir_formato.");
      break;
    case "artes":
      if (post.brief.precisaFotoReal)
        return nao(
          "Invariante 4 (§8.2): a peça representa produto, obra, fábrica ou pessoas da EM Vidros e exige foto real. Não gere." +
            " Chame buscar_fotos e usar_foto. Se o banco não tiver foto que sirva, monte um brief novo com precisa_foto_real false" +
            " e um ângulo tipográfico que não mostre produto, obra nem pessoas, e gere a partir dele.",
        );
      if (!formato) return nao("Invariante 1: o formato não foi definido. Chame definir_formato.");
      if (post.etapa === "formato") return nao("Invariante 2: o headline vem antes da imagem. Chame definir_headline.");
      if ("peca" in post && post.peca.origem === "foto")
        return nao("A arte deste post é uma foto real do banco. Para gerar, monte um brief novo.");
      break;
    case "escolha":
      if ("peca" in post && post.peca.origem === "foto") return nao("A arte deste post é uma foto real do banco; não há variações para escolher.");
      break;
    case "legenda":
      if (formato === "stories") return nao("Invariante 3: stories não têm legenda. Não chame esta tool.");
      break;
    case "story":
      if (formato !== "ambos") return nao("derivar_story só existe no formato ambos.");
      if ("peca" in post && post.peca.origem === "foto")
        return nao("§8.2: a arte escolhida é uma foto real e não pode ser regenerada em 9:16. A versão vertical já saiu da própria foto.");
      break;
    case "ajuste":
    case "voltar":
      if ("peca" in post && post.peca.origem === "foto") return nao("§8.2: a arte escolhida é uma foto real, e a IA não mexe em foto real.");
      if (tipo === "voltar" && "peca" in post && !("anteriores" in post.peca.arte && post.peca.arte.anteriores?.length))
        return nao("Esta arte não tem ajuste para desfazer. Ela já está como foi gerada.");
      break;
  }

  if (!naOrigem(post, tipo))
    return nao(`Fora de ordem: o post ${post.postId} está na etapa "${post.etapa}". Próximo passo: ${proximoPasso(post)}.`);
  return { ok: true, post };
}

/** Headline que alimenta uma nova geração. Uma escolhida de foto real já foi recusada por exigir. */
export function headlineParaGerar(p: Origem<"artes">): Headline | null {
  if (!("peca" in p)) return p.headline;
  return p.peca.origem === "gerada" ? p.peca.headline : null;
}

export function transicionar(post: EtapaPost | null, evento: Evento): Permissao<EtapaPost> {
  const ok = (p: EtapaPost) => ({ ok: true as const, post: p });

  switch (evento.tipo) {
    case "formato": {
      const r = exigir(post, "formato");
      if (!r.ok) return r;
      return ok({ etapa: "formato", postId: r.post.postId, brief: r.post.brief, formato: evento.formato });
    }
    case "headline": {
      const r = exigir(post, "headline");
      if (!r.ok) return r;
      const { postId, brief, formato } = r.post;
      return ok({ etapa: "headline", postId, brief, formato, headline: evento.headline });
    }
    case "artes": {
      const r = exigir(post, "artes");
      if (!r.ok) return r;
      const p = r.post;
      const headline = headlineParaGerar(p);
      if (!headline) return { ok: false, motivo: "Sem headline para gerar." };
      const legenda = p.etapa === "legenda" ? p.legenda : p.etapa === "artes" ? p.legenda : undefined;
      return ok({ etapa: "artes", postId: p.postId, brief: p.brief, formato: p.formato, headline, artes: evento.artes, ...(legenda && { legenda }) });
    }
    case "escolha": {
      const r = exigir(post, "escolha");
      if (!r.ok) return r;
      const p = r.post;
      const opcoes = "peca" in p ? p.opcoes : p.artes;
      const headline = "peca" in p ? (p.peca.origem === "gerada" ? p.peca.headline : null) : p.headline;
      const arte = opcoes.find((a) => a.variant === evento.variante);
      if (!arte) return { ok: false, motivo: `Não existe a variação v${evento.variante}. As opções são ${opcoes.map((a) => `v${a.variant}`).join(", ")}.` };
      if (!headline || "foto" in arte) return { ok: false, motivo: "A arte deste post é uma foto real do banco; não há variações para escolher." };
      const { postId, brief, formato } = p;
      const mesma = "peca" in p && p.peca.arte.variant === arte.variant;
      const peca: Peca = { origem: "gerada", headline, arte };
      // A legenda é do brief e vale para qualquer variação; a versão 9:16 sai do conceito, então só fica se a arte for a mesma.
      const storyPath = mesma ? p.storyPath : null;
      const legenda = p.etapa === "legenda" || p.etapa === "artes" ? p.legenda : undefined;
      if (legenda) return ok({ etapa: "legenda", postId, brief, formato, peca, opcoes, storyPath, legenda });
      return ok({ etapa: "escolhida", postId, brief, formato, peca, opcoes, storyPath });
    }
    case "foto": {
      const r = exigir(post, "foto");
      if (!r.ok) return r;
      const { postId, brief, formato } = r.post;
      return ok({ etapa: "escolhida", postId, brief, formato, peca: { origem: "foto", arte: evento.arte }, opcoes: [evento.arte], storyPath: evento.storyPath });
    }
    case "story": {
      const r = exigir(post, "story");
      if (!r.ok) return r;
      return ok({ ...r.post, storyPath: evento.path });
    }
    case "legenda": {
      const r = exigir(post, "legenda");
      if (!r.ok) return r;
      if (r.post.etapa === "artes") return ok({ ...r.post, legenda: evento.legenda });
      return ok({ ...r.post, etapa: "legenda", legenda: evento.legenda });
    }
    case "ajuste":
    case "voltar": {
      const r = exigir(post, evento.tipo);
      if (!r.ok) return r;
      const p = r.post;
      if (p.peca.origem !== "gerada") return { ok: false, motivo: "§8.2: a arte escolhida é uma foto real, e a IA não mexe em foto real." };
      const { anteriores = [], ...arte } = p.peca.arte;
      // A story saiu da versão de antes do ajuste e não vale para a nova; voltar traz a story daquela versão.
      const [nova, storyPath]: [ArtVariant, string | null] =
        evento.tipo === "ajuste"
          ? [{ ...arte, path: evento.path, problemas: evento.problemas, anteriores: [...anteriores, { path: arte.path, problemas: arte.problemas, storyPath: p.storyPath }] }, null]
          : voltarUma(arte, anteriores);
      const opcoes = p.opcoes.map((a) => (a.variant === arte.variant ? nova : a));
      return ok({ ...p, peca: { ...p.peca, arte: nova }, opcoes, storyPath });
    }
  }
}

/** A versão de antes do último ajuste, com a story dela. A arte sem ajuste nenhum volta sem `anteriores`, como foi gerada. */
function voltarUma(arte: Omit<ArtVariant, "anteriores">, anteriores: VersaoAnterior[]): [ArtVariant, string | null] {
  const { path, problemas, storyPath } = anteriores.at(-1)!;
  const resto = anteriores.slice(0, -1);
  return [{ ...arte, path, problemas, ...(resto.length ? { anteriores: resto } : {}) }, storyPath];
}

/** O JPEG e a legenda de uma publicação. Sai post com a peça escolhida, no formato que ele tem. */
export function midiaParaPublicar(
  post: EtapaPost | null,
  mediaType: MediaType,
): Permissao<{ postId: number; path: string; legenda: string | undefined }> {
  if (!post) return { ok: false, motivo: "Não há post em andamento nesta conversa." };
  if (!("peca" in post)) return { ok: false, motivo: `O post ainda não tem a peça escolhida. Próximo passo: ${proximoPasso(post)}.` };
  const { postId, formato, peca, storyPath } = post;
  const legenda = post.etapa === "escolhida" ? null : post.legenda;
  if (mediaType === "IMAGE") {
    if (formato === "stories") return { ok: false, motivo: "Este post é só stories; não há peça de feed." };
    return { ok: true, post: { postId, path: peca.arte.path, legenda: legenda ?? undefined } };
  }
  if (formato === "feed") return { ok: false, motivo: "Este post é só feed; não há peça 9:16." };
  const path = formato === "stories" ? peca.arte.path : storyPath;
  if (!path) return { ok: false, motivo: "Falta a versão stories." };
  return { ok: true, post: { postId, path, legenda: undefined } };
}

export function resumoDoPost(post: EtapaPost | null): string {
  if (!post) return "Nenhum post em andamento nesta conversa.";
  const formato = formatoDe(post);
  return [
    `Post ${post.postId}, etapa "${post.etapa}".`,
    `Brief: ${JSON.stringify(post.brief)}.`,
    formato ? `Formato: ${formato}.` : "Formato ainda não definido.",
    `Próximo passo: ${proximoPasso(post)}.`,
  ].join(" ");
}

/**
 * Uma fila por conversa para o que mexe no post: delegações e produzir_post. O Chefe pode chamar
 * duas no mesmo passo; a segunda espera a primeira terminar e começa do post que ela deixou.
 */
const filas = new Map<string, Promise<void>>();

export async function entrarNaFila(conversaId: string): Promise<() => void> {
  const anterior = filas.get(conversaId) ?? Promise.resolve();
  let sair!: () => void;
  const vez = new Promise<void>((r) => (sair = r));
  const cauda = anterior.then(() => vez);
  filas.set(conversaId, cauda);
  await anterior;
  return () => {
    sair();
    if (filas.get(conversaId) === cauda) filas.delete(conversaId);
  };
}

// --- persistência: a linha de posts continua sendo a fonte que o scheduler e a cota leem ---

interface PostRow {
  id: number;
  brief: string;
  formato: Formato | null;
  headline: string | null;
  arts: string | null;
  chosen: number | null;
  story_path: string | null;
  legenda: string | null;
}

function lerLinha(row: PostRow): EtapaPost {
  const base: Base = { postId: row.id, brief: JSON.parse(row.brief) };
  if (!row.formato) return { ...base, etapa: "brief" };
  const formato = row.formato;
  // As linhas de antes dos blocos gravaram só a headline e o apoio.
  const headline: Headline | null = row.headline ? { blocos: [], ...JSON.parse(row.headline) } : null;
  const artes = artesGravadas(row.arts);
  const arte = row.chosen ? artes.find((a) => a.variant === row.chosen) : undefined;

  if (arte) {
    const peca: Peca = "foto" in arte || !headline ? { origem: "foto", arte } : { origem: "gerada", headline, arte };
    const comPeca: ComPeca = { ...base, formato, peca, opcoes: artes, storyPath: row.story_path };
    if (row.legenda) return { ...comPeca, etapa: "legenda", legenda: row.legenda };
    return { ...comPeca, etapa: "escolhida" };
  }
  if (headline && artes.length) return { ...base, etapa: "artes", formato, headline, artes, ...(row.legenda && { legenda: row.legenda }) };
  if (headline) return { ...base, etapa: "headline", formato, headline };
  return { ...base, etapa: "formato", formato };
}

/**
 * posts.arts de antes das referências no chat. As de antes da Biblioteca têm `style`, e "foto-real" marcava a foto do banco;
 * as seguintes têm só o id em `referencia`. Nenhuma guarda a imagem, então voltam sem `ancora`. O id fica, para a story
 * derivada saber que a arte veio de uma referência e pular o gate de paleta.
 */
type ArteGravada = Omit<ArtVariant, "referencia" | "conceito"> & {
  foto?: true;
  style?: string;
  referencia?: string | null;
  /** Os conceitos de antes do lugar do logo e da paleta não têm esses campos. */
  conceito?: Omit<Conceito, keyof typeof CONCEITO_ANTIGO> & Partial<Conceito>;
};

function artesGravadas(arts: string | null): Arte[] {
  const gravadas: ArteGravada[] = arts ? JSON.parse(arts) : [];
  return gravadas.map(arteAtual);
}

function arteAtual({ foto, style, referencia, conceito, ...resto }: ArteGravada): Arte {
  if (foto || style === "foto-real") return { variant: resto.variant, foto: true, path: resto.path, problemas: resto.problemas };
  const atual = conceito ? { ...resto, conceito: conceitoAtual(conceito) } : resto;
  return referencia ? { ...atual, referencia } : atual;
}

const conceitoAtual = ({ logo, paleta, lugares, ...resto }: NonNullable<ArteGravada["conceito"]>): Conceito => ({
  ...resto,
  logo: logo ?? CONCEITO_ANTIGO.logo,
  paleta: paleta ?? CONCEITO_ANTIGO.paleta,
  lugares: lugares ?? [...CONCEITO_ANTIGO.lugares],
});

const STATUS: Record<Etapa, string> = {
  brief: "draft",
  formato: "draft",
  headline: "draft",
  artes: "generated",
  escolhida: "chosen",
  legenda: "chosen",
};

export async function postDaConversa(conversaId: string): Promise<EtapaPost | null> {
  const row = await primeira(q<PostRow>`SELECT p.* FROM conversas c JOIN posts p ON p.id = c.post_id WHERE c.id = ${conversaId}`);
  return row ? lerLinha(row) : null;
}

/** O post pelo id, lido como a conversa lê o dela. É por onde a tela de calendário agenda. */
export async function postPorId(postId: number): Promise<EtapaPost | null> {
  const row = await primeira(q<PostRow>`SELECT * FROM posts WHERE id = ${postId}`);
  return row ? lerLinha(row) : null;
}

export async function abrirConversa(conversaId: string, botId: string): Promise<void> {
  await q`INSERT INTO conversas (id, bot_id) VALUES (${conversaId}, ${botId}) ON CONFLICT (id) DO NOTHING`;
}

/** Um brief novo abre um post novo e vira o post em andamento da conversa. */
export async function criarPost(conversaId: string, brief: Brief, formato: Formato | null): Promise<EtapaPost> {
  const { id } = (await primeira(q<{ id: number }>`INSERT INTO posts (brief, pilar, formato) VALUES (${JSON.stringify(brief)}, ${brief.pilar}, ${formato}) RETURNING id`))!;
  await q`UPDATE conversas SET post_id = ${id}, updated_at = ${utcDe(Date.now())} WHERE id = ${conversaId}`;
  const base: Base = { postId: id, brief };
  return formato ? { ...base, etapa: "formato", formato } : { ...base, etapa: "brief" };
}

export async function gravarPost(post: EtapaPost): Promise<void> {
  const formato = formatoDe(post);
  let headline: Headline | null = null;
  let artes: Arte[] | null = null;
  let chosen: number | null = null;
  let storyPath: string | null = null;
  let legenda: string | null = null;

  switch (post.etapa) {
    case "brief":
    case "formato":
      break;
    case "headline":
      headline = post.headline;
      break;
    case "artes":
      headline = post.headline;
      artes = post.artes;
      legenda = post.legenda ?? null;
      break;
    case "escolhida":
    case "legenda":
      headline = post.peca.origem === "gerada" ? post.peca.headline : null;
      artes = post.opcoes;
      chosen = post.peca.arte.variant;
      storyPath = post.storyPath;
      if (post.etapa === "legenda") legenda = post.legenda;
      break;
  }

  await q`UPDATE posts SET formato = ${formato}, headline = ${headline && JSON.stringify(headline)}, arts = ${artes && JSON.stringify(artes)},
    chosen = ${chosen}, story_path = ${storyPath}, legenda = ${legenda}, status = ${STATUS[post.etapa]}
    WHERE id = ${post.postId}`;
  const daArte = (a: Arte): ImagemNova => ({
    path: a.path,
    tipo: "foto" in a ? "foto" : "variacao",
    variante: a.variant,
    formato: formato === "stories" ? "stories" : "feed",
    conceito: "foto" in a ? undefined : a.conceito,
  });
  const story: ImagemNova[] = storyPath ? [{ path: storyPath, tipo: "story", variante: null, formato: "stories" }] : [];
  await guardarImagens(post.postId, [...(artes ?? []).map(daArte), ...story]);
}
