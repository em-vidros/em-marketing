import { statSync } from "node:fs";
import type { UIMessage } from "ai";
import type { BotId } from "../agent/bots";
import { ehUrl } from "../armazem";
import { Conceito } from "../domain/art/conceito";
import { custoDe } from "../domain/precos";
import { q, transacao } from "../v2/banco";

/**
 * As tabelas do fluxo de posts, da fila e das conversas, no mesmo Postgres de src/v2.
 * Datas de texto ficam como "AAAA-MM-DD HH:MM:SS" em UTC (utcDe), epoch ms em double precision.
 * Roda em todo boot: só cria o que falta. A trava impede dois boots ao mesmo tempo (Vercel) de criar a mesma tabela.
 */
export async function criarTabelas(): Promise<void> {
  await transacao(async () => {
    await q`SELECT pg_advisory_xact_lock(4207)`;

    await q`CREATE TABLE IF NOT EXISTS posts (
      id serial PRIMARY KEY,
      brief text,                     -- JSON {pilar, tema, angulo, data, precisaFotoReal}
      pilar text,                     -- §12.1: PROVA|AUTORIDADE|GENTE|MARCA (cota do mês)
      formato text CHECK (formato IN ('feed','stories','ambos')),
      headline text,
      legenda text,
      arts text,                      -- JSON [{variant, ancora, path, problemas}]; a foto real tem foto: true; linhas antigas têm style ou referencia
      chosen integer,                 -- 1..3
      story_path text,
      status text DEFAULT 'draft',    -- draft|generated|chosen|scheduled|published|failed
      created_at text DEFAULT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS')
    )`;

    // Uma conversa com um bot. post_id é o post em andamento dela (agent/post.ts).
    // user_id é o dono (tabela user do better-auth); NULL nas conversas do script de
    // terminal, que nenhum usuário enxerga. mensagens é o UIMessage[] da conversa em JSON.
    await q`CREATE TABLE IF NOT EXISTS conversas (
      id text PRIMARY KEY,
      bot_id text NOT NULL,
      post_id integer REFERENCES posts(id),
      user_id text,
      titulo text,
      mensagens text NOT NULL DEFAULT '[]',
      created_at text DEFAULT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS'),
      updated_at text DEFAULT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS'),
      arquivada_em double precision,  -- epoch ms; NULL = na lista principal
      apagada_em double precision     -- epoch ms; NULL = viva. O boot remove de vez depois de 30 dias.
    )`;
    await q`CREATE INDEX IF NOT EXISTS conversas_usuario ON conversas(user_id, updated_at)`;
    // A pauta de onde a conversa nasceu (agent/calendario.ts). A pauta é da equipe; cada pessoa tem a sua conversa para ela.
    await q`ALTER TABLE conversas ADD COLUMN IF NOT EXISTS pauta_id integer`;
    await q`CREATE INDEX IF NOT EXISTS conversas_pauta ON conversas(pauta_id, user_id)`;
    // O turno do bot em andamento (agent/conversas.ts, comecarTurno). turno_ate é o fim do aluguel em epoch ms,
    // NULL = livre. parar_em é quando alguém apertou Parar nesse turno.
    await q`ALTER TABLE conversas ADD COLUMN IF NOT EXISTS turno_ate double precision`;
    await q`ALTER TABLE conversas ADD COLUMN IF NOT EXISTS parar_em double precision`;

    // Uma delegação do Chefe a um especialista (agent/tarefas.ts). conversa_id é a
    // conversa do Chefe; mensagens é o UIMessage[] do especialista em JSON.
    await q`CREATE TABLE IF NOT EXISTS tarefas (
      id text PRIMARY KEY,
      conversa_id text NOT NULL REFERENCES conversas(id),
      bot_id text NOT NULL,
      pedido text NOT NULL,
      status text NOT NULL CHECK (status IN ('na_fila','trabalhando','concluida','falhou')),
      mensagens text NOT NULL DEFAULT '[]',
      resumo text,
      erro text,
      criada_em double precision NOT NULL,     -- epoch ms
      atualizada_em double precision NOT NULL
    )`;
    await q`CREATE INDEX IF NOT EXISTS tarefas_conversa ON tarefas(conversa_id, criada_em)`;
    await q`CREATE INDEX IF NOT EXISTS tarefas_status ON tarefas(status)`;

    // queue e publicacoes apontam para exatamente uma fonte: um post do fluxo antigo ou uma arte do
    // estúdio (uuid de artes de src/v2, guardado como texto e sem REFERENCES).
    await q`CREATE TABLE IF NOT EXISTS queue (
      id serial PRIMARY KEY,
      post_id integer REFERENCES posts(id),
      arte_id text,
      media_type text NOT NULL CHECK (media_type IN ('IMAGE','STORIES')),
      publish_at text NOT NULL,       -- "AAAA-MM-DD HH:MM:SS" em UTC (utcDe)
      status text DEFAULT 'pending',  -- pending|publishing|done|failed|cancelled
      error text,
      jpeg_path text NOT NULL,        -- o JPEG que sai, fixado no agendamento
      legenda text,                   -- só IMAGE; a API rejeita legenda em STORIES
      CHECK ((post_id IS NULL) <> (arte_id IS NULL))
    )`;

    await q`CREATE TABLE IF NOT EXISTS media (
      id text PRIMARY KEY,            -- opaco (crypto random)
      path text NOT NULL,
      expired integer DEFAULT 0,
      mtime double precision          -- mtime do arquivo quando a URL foi criada (urlDaMidia)
    )`;

    // Uma linha por gravação da config de um bot (agent/config.ts). Só cresce: a versão
    // atual é a de maior id, e voltar a uma antiga grava uma linha nova com o texto dela.
    await q`CREATE TABLE IF NOT EXISTS versoes_bot (
      id serial PRIMARY KEY,
      bot_id text NOT NULL,
      nome text NOT NULL,
      descricao text NOT NULL,
      modelo text NOT NULL,
      prompt text NOT NULL,
      criada_em double precision NOT NULL,     -- epoch ms
      autor text NOT NULL             -- e-mail de quem gravou
    )`;
    await q`CREATE INDEX IF NOT EXISTS versoes_bot_bot ON versoes_bot(bot_id, id)`;
    // NULL é o padrão do bot: o código para os fixos, a primeira versão para os criados.
    // Assim uma mudança nas regras do código chega aos fixos que só tiveram o prompt editado.
    await q`ALTER TABLE versoes_bot ADD COLUMN IF NOT EXISTS setor text`;
    await q`ALTER TABLE versoes_bot ADD COLUMN IF NOT EXISTS regras text`;
    await q`ALTER TABLE versoes_bot ADD COLUMN IF NOT EXISTS tools text`; // JSON ToolName[]
    await q`ALTER TABLE versoes_bot ADD COLUMN IF NOT EXISTS marca boolean`;

    // Os bots que a equipe criou. Os fixos ficam no código (agent/bots.ts). A config editável
    // fica em versoes_bot, como a dos fixos; aqui só o que não muda: a aparência e quem criou.
    await q`CREATE TABLE IF NOT EXISTS bots (
      id text PRIMARY KEY,
      forma text NOT NULL,
      cor text NOT NULL,
      criado_por text NOT NULL,
      criado_em double precision NOT NULL,   -- epoch ms
      apagado_em double precision           -- epoch ms; as conversas dele continuam legíveis
    )`;

    // A memória de cada bot, a mesma para a equipe toda. Entra no prompt de todo turno.
    await q`CREATE TABLE IF NOT EXISTS memorias_bot (
      bot_id text PRIMARY KEY,
      texto text NOT NULL,
      atualizada_em double precision NOT NULL,   -- epoch ms
      autor text                                -- e-mail; NULL quando o próprio bot gravou com lembrar
    )`;

    // Uma linha por mídia efetivamente publicada. É a única chave que liga uma peça
    // deste sistema ao objeto que existe no Instagram: sem ela nenhuma métrica é
    // atribuível a um post, e a Graph API não devolve "qual das minhas mídias veio deste brief".
    // Um post pode gerar duas publicações (IMAGE do feed + STORIES), por isso a
    // tabela é separada de posts em vez de uma coluna.
    await q`CREATE TABLE IF NOT EXISTS publicacoes (
      id serial PRIMARY KEY,
      post_id integer REFERENCES posts(id),
      arte_id text,
      media_type text NOT NULL CHECK (media_type IN ('IMAGE','STORIES')),
      ig_media_id text NOT NULL,
      permalink text,
      published_at text DEFAULT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS'),
      CHECK ((post_id IS NULL) <> (arte_id IS NULL))
    )`;
    await q`CREATE UNIQUE INDEX IF NOT EXISTS publicacoes_ig_media_id ON publicacoes(ig_media_id)`;

    // A peça pronta (pecas_prontas, de src/v2) é a terceira fonte. O CHECK troca "post ou arte" por
    // "exatamente uma das três"; queue_check e publicacoes_check são os nomes que o Postgres deu ao CHECK sem nome.
    await q`ALTER TABLE queue ADD COLUMN IF NOT EXISTS peca_id text`;
    await q`ALTER TABLE publicacoes ADD COLUMN IF NOT EXISTS peca_id text`;
    // Quando o tick pegou a linha, em epoch ms. Uma linha em publishing há tempo demais é de um processo que morreu (domain/scheduler).
    await q`ALTER TABLE queue ADD COLUMN IF NOT EXISTS publicando_desde double precision`;
    await q`ALTER TABLE queue DROP CONSTRAINT IF EXISTS queue_check`;
    await q`ALTER TABLE publicacoes DROP CONSTRAINT IF EXISTS publicacoes_check`;
    if (!(await primeira(q`SELECT 1 FROM pg_constraint WHERE conname = 'queue_uma_fonte'`)))
      await q`ALTER TABLE queue ADD CONSTRAINT queue_uma_fonte CHECK (num_nonnulls(post_id, arte_id, peca_id) = 1)`;
    if (!(await primeira(q`SELECT 1 FROM pg_constraint WHERE conname = 'publicacoes_uma_fonte'`)))
      await q`ALTER TABLE publicacoes ADD CONSTRAINT publicacoes_uma_fonte CHECK (num_nonnulls(post_id, arte_id, peca_id) = 1)`;

    // Banco de fotos reais (§8.2). A política proíbe gerar produto, obra, fábrica e
    // pessoas; sem um lugar para as fotos de verdade, a proibição vira paralisia e
    // o caminho de menor resistência volta a ser gerar por IA.
    await q`CREATE TABLE IF NOT EXISTS fotos (
      id serial PRIMARY KEY,
      path text NOT NULL,
      descricao text,                 -- o que a foto mostra, em português
      produto text,                   -- box, guarda-corpo, espelho, fachada, ACM...
      unidade text,                   -- Raposa, Imperatriz, Teresina...
      contexto text,                  -- obra | fabrica | loja | equipe | produto
      tags text,                      -- lista separada por vírgula, para busca
      largura integer,
      altura integer,
      usos integer DEFAULT 0,
      created_at text DEFAULT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS')
    )`;

    // A ideia do que postar num dia, antes de existir post (.specs/project/CALENDARIO.md).
    // Da equipe, como a fila: todo usuário vê e edita. conversa_id é a conversa com o Chefe
    // aberta por "Criar com o Chefe"; sem REFERENCES porque a lixeira remove conversas de vez.
    await q`CREATE TABLE IF NOT EXISTS pautas (
      id serial PRIMARY KEY,
      dia text NOT NULL,              -- AAAA-MM-DD em America/Sao_Paulo
      hora text,                      -- HH:MM; NULL = o dia inteiro
      titulo text NOT NULL,
      pilar text CHECK (pilar IN ('PROVA','AUTORIDADE','GENTE','MARCA')),
      nota text NOT NULL DEFAULT '',
      conversa_id text,
      criada_por text NOT NULL,       -- id do usuário (better-auth)
      criada_em double precision NOT NULL,     -- epoch ms
      atualizada_em double precision NOT NULL,
      apagada_em double precision     -- epoch ms; NULL = viva
    )`;
    await q`CREATE INDEX IF NOT EXISTS pautas_dia ON pautas(dia)`;

    // Feriados e datas que a equipe cadastra no calendário, somados às fixas de
    // domain/scheduler/calendar.ts. Os bots leem as duas pelo proximas_datas.
    await q`CREATE TABLE IF NOT EXISTS datas_comemorativas (
      id serial PRIMARY KEY,
      mmdd text NOT NULL,             -- MM-DD
      ano integer,                    -- NULL = repete todo ano
      nome text NOT NULL,
      teste text NOT NULL DEFAULT 'empresa' CHECK (teste IN ('setor','regiao','empresa')),
      porque text NOT NULL DEFAULT '',
      criada_por text NOT NULL,       -- id do usuário (better-auth)
      criada_em double precision NOT NULL,     -- epoch ms
      atualizada_em double precision NOT NULL,
      apagada_em double precision     -- epoch ms; NULL = viva
    )`;

    // Uma linha por chamada às APIs de IA (domain/uso.ts). em é epoch ms.
    await q`CREATE TABLE IF NOT EXISTS uso_api (
      id serial PRIMARY KEY,
      em double precision NOT NULL,
      origem text NOT NULL,
      modelo text NOT NULL,
      entrada integer NOT NULL DEFAULT 0,
      saida integer NOT NULL DEFAULT 0,
      imagens integer NOT NULL DEFAULT 0
    )`;
    await q`CREATE INDEX IF NOT EXISTS uso_api_em ON uso_api(em)`;
    // custo é US$ pela tabela de domain/precos.ts no momento da chamada; conversa e post_id dão o custo de cada post.
    await q`ALTER TABLE uso_api
      ADD COLUMN IF NOT EXISTS cache_lido integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS cache_escrito integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS entrada_imagem integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS custo double precision,
      ADD COLUMN IF NOT EXISTS conversa text,
      ADD COLUMN IF NOT EXISTS post_id integer`;
    await q`CREATE INDEX IF NOT EXISTS uso_api_post ON uso_api(post_id) WHERE post_id IS NOT NULL`;
    await custearUsoAntigo();

    // Toda imagem que o fluxo de posts já gravou: variações, versões 9:16 e fotos recortadas. Só cresce.
    // posts.arts guarda só a última geração, e gerar de novo apagaria as anteriores da Biblioteca.
    await q`CREATE TABLE IF NOT EXISTS imagens_geradas (
      id serial PRIMARY KEY,
      post_id integer NOT NULL REFERENCES posts(id),
      path text NOT NULL UNIQUE,
      tipo text NOT NULL CHECK (tipo IN ('variacao','story','foto')),
      variante integer,               -- 1..3 nas variações e fotos; NULL no story
      estilo text,
      formato text NOT NULL CHECK (formato IN ('feed','stories')),
      criada_em double precision NOT NULL     -- epoch ms
    )`;
    await q`CREATE INDEX IF NOT EXISTS imagens_geradas_criada ON imagens_geradas(criada_em)`;
    // O conceito da variação, em JSON. A Biblioteca guarda todas as rodadas, e posts.arts só a última.
    await q`ALTER TABLE imagens_geradas ADD COLUMN IF NOT EXISTS conceito text`;
    const { vazia } = (await primeira(q<{ vazia: boolean }>`SELECT NOT EXISTS (SELECT 1 FROM imagens_geradas) AS vazia`))!;
    if (vazia) {
      // Os posts de antes desta tabela: entra o que ainda está em posts.arts e posts.story_path.
      await q`INSERT INTO imagens_geradas (post_id, path, tipo, variante, estilo, formato, criada_em)
        SELECT p.id, a->>'path', CASE WHEN a->>'style' = 'foto-real' THEN 'foto' ELSE 'variacao' END, (a->>'variant')::int, a->>'style',
          CASE WHEN p.formato = 'stories' THEN 'stories' ELSE 'feed' END, extract(epoch FROM p.created_at::timestamp) * 1000
        FROM posts p, jsonb_array_elements(p.arts::jsonb) a
        WHERE p.arts IS NOT NULL
        ON CONFLICT (path) DO NOTHING`;
      await q`INSERT INTO imagens_geradas (post_id, path, tipo, formato, criada_em)
        SELECT id, story_path, 'story', 'stories', extract(epoch FROM created_at::timestamp) * 1000 FROM posts WHERE story_path IS NOT NULL
        ON CONFLICT (path) DO NOTHING`;
    }

    // Valores soltos que o servidor grava em tempo de execução, como as credenciais do login da Meta.
    await q`CREATE TABLE IF NOT EXISTS configuracoes (
      chave text PRIMARY KEY,
      valor text NOT NULL
    )`;
  });
}

/**
 * As linhas de antes da coluna custo. Elas não separam cache nem token de imagem, então a imagem
 * entra pelo preço do texto e o custo antigo sai menor que o real.
 */
async function custearUsoAntigo(): Promise<void> {
  const linhas = await q<{ id: number; modelo: string; entrada: number; saida: number }>`SELECT id, modelo, entrada, saida FROM uso_api WHERE custo IS NULL`;
  const custos = linhas.flatMap((l) => {
    const custo = custoDe(l);
    return custo === null ? [] : [{ id: l.id, custo }];
  });
  if (custos.length === 0) return;
  await q`UPDATE uso_api SET custo = c.custo FROM unnest(${custos.map((c) => c.id)}::int[], ${custos.map((c) => c.custo)}::double precision[]) AS c(id, custo)
    WHERE uso_api.id = c.id`;
}

/** A primeira linha, ou null. */
export const primeira = async <T>(linhas: Promise<T[]>): Promise<T | null> => (await linhas)[0] ?? null;

/**
 * `fn` em cada item, um de cada vez. É como as listas chamam urlDaMidia: duas chamadas em paralelo
 * para o mesmo arquivo não achariam a linha uma da outra e criariam dois ids para ele.
 */
export async function emOrdem<T, R>(itens: readonly T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const feitos: R[] = [];
  for (const item of itens) feitos.push(await fn(item));
  return feitos;
}

export async function newMediaId(path: string): Promise<string> {
  const id = crypto.randomUUID().replace(/-/g, "");
  await q`INSERT INTO media (id, path) VALUES (${id}, ${path})`;
  return id;
}

/**
 * A URL de um arquivo para a tela mostrar a imagem. No Blob a própria URL serve, que é pública.
 * No disco é /media/:id, reaproveitando a linha viva do mesmo arquivo enquanto ele não muda, para
 * não criar uma linha por leitura. Uma arte refeita é gravada no mesmo caminho; o mtime novo dá
 * um id novo, e o navegador não mostra a do cache.
 */
export async function urlDaMidia(path: string): Promise<string> {
  if (ehUrl(path)) return path;
  const mtime = statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? null;
  const viva = await primeira(q<{ id: string }>`SELECT id FROM media WHERE path = ${path} AND mtime IS NOT DISTINCT FROM ${mtime}::double precision AND expired = 0 LIMIT 1`);
  if (viva) return `/media/${viva.id}`;
  const id = crypto.randomUUID().replace(/-/g, "");
  await q`INSERT INTO media (id, path, mtime) VALUES (${id}, ${path}, ${mtime})`;
  return `/media/${id}`;
}

// Leituras das telas Atividade e Biblioteca (server/rotas.ts).

export type Pilar = "PROVA" | "AUTORIDADE" | "GENTE" | "MARCA";
export type StatusPost = "draft" | "generated" | "chosen" | "scheduled" | "published" | "failed";
export type Formato = "feed" | "stories" | "ambos";
export type TipoMidia = "IMAGE" | "STORIES";

/** De onde sai o que a fila publica: um post do fluxo antigo, uma arte do estúdio ou uma peça pronta (src/v2). */
export type Fonte = { tipo: "post"; postId: number } | { tipo: "arte"; arteId: string } | { tipo: "peca"; pecaId: string };

/** post_id, arte_id e peca_id de uma linha de queue ou publicacoes: o CHECK da tabela garante exatamente uma. */
export type ColunasDaFonte =
  | { post_id: number; arte_id: null; peca_id: null }
  | { post_id: null; arte_id: string; peca_id: null }
  | { post_id: null; arte_id: null; peca_id: string };

/** Os valores de post_id, arte_id e peca_id, nesta ordem, para gravar. */
export const colunasDaFonte = (f: Fonte): [number | null, string | null, string | null] =>
  f.tipo === "post" ? [f.postId, null, null] : f.tipo === "arte" ? [null, f.arteId, null] : [null, null, f.pecaId];

export const fonteDa = (r: ColunasDaFonte): Fonte =>
  r.post_id !== null ? { tipo: "post", postId: r.post_id } : r.arte_id !== null ? { tipo: "arte", arteId: r.arte_id } : { tipo: "peca", pecaId: r.peca_id };

export interface ColunasDoPost {
  arts: string | null;
  chosen: number | null;
}

/** URLs das artes, com a escolhida primeiro. */
function artesDo({ arts, chosen }: ColunasDoPost): Promise<string[]> {
  const artes = (arts ? JSON.parse(arts) : []) as { variant: number; path: string }[];
  const ordem = [...artes].sort((a, b) => Number(b.variant === chosen) - Number(a.variant === chosen));
  return emOrdem(ordem, (a) => urlDaMidia(a.path));
}

export const capaDo = async (p: ColunasDoPost): Promise<string | null> => (await artesDo(p))[0] ?? null;

/** posts.headline guarda o JSON {headline, apoio} que agent/post.ts grava; a tela mostra só o texto.
 * Linhas do pipeline antigo guardam o texto puro, e uma linha dessas não pode derrubar a lista inteira. */
export function headlineDo(coluna: string | null): string | null {
  if (!coluna) return null;
  try {
    const valor: unknown = JSON.parse(coluna);
    if (valor && typeof valor === "object" && typeof (valor as { headline?: unknown }).headline === "string") return (valor as { headline: string }).headline;
  } catch {}
  return coluna;
}

/** "2026-10-15 21:00:00" (UTC, sem fuso, como as colunas de data em texto guardam) para ISO com Z. */
export const isoDoUtc = (s: string) => `${s.replace(" ", "T")}Z`;

/**
 * Epoch ms para o formato de queue.publish_at e publicacoes.published_at. O scheduler compara
 * publish_at como texto, então outro formato (o ISO com T e Z) quebraria a comparação.
 */
export const utcDe = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);

/** Uma peça da Biblioteca. `conversaId` é a conversa do usuário que trabalhou nela, se houver. */
export interface Peca {
  id: number;
  headline: string | null;
  legenda: string | null;
  tema: string | null;
  pilar: Pilar | null;
  formato: Formato | null;
  status: StatusPost;
  criadaEm: string;
  artes: string[];
  conversaId: string | null;
}

export async function pecasDoUsuario(userId: string): Promise<Peca[]> {
  const linhas = await q<
    ColunasDoPost & {
      id: number;
      headline: string | null;
      legenda: string | null;
      brief: string | null;
      pilar: Pilar | null;
      formato: Formato | null;
      status: StatusPost;
      created_at: string;
      conversa_id: string | null;
    }
  >`SELECT p.id, p.headline, p.legenda, p.brief, p.pilar, p.formato, p.status, p.created_at, p.arts, p.chosen,
      (SELECT c.id FROM conversas c WHERE c.post_id = p.id AND c.user_id = ${userId} AND c.apagada_em IS NULL ORDER BY c.updated_at DESC LIMIT 1) AS conversa_id
    FROM posts p ORDER BY p.created_at DESC, p.id DESC`;
  return emOrdem(linhas, async (r) => ({
    id: r.id,
    headline: headlineDo(r.headline),
    legenda: r.legenda,
    tema: r.brief ? ((JSON.parse(r.brief) as { tema?: string }).tema ?? null) : null,
    pilar: r.pilar,
    formato: r.formato,
    status: r.status ?? "draft",
    criadaEm: isoDoUtc(r.created_at),
    artes: await artesDo(r),
    conversaId: r.conversa_id,
  }));
}

export type TipoImagem = "variacao" | "story" | "foto";

export interface ImagemNova {
  path: string;
  tipo: TipoImagem;
  variante: number | null;
  formato: "feed" | "stories";
  /** A ideia visual da variação. A story derivada e a foto real não têm. */
  conceito?: Conceito;
}

/** Registra as imagens de um post na Biblioteca. Um caminho já registrado fica como está, com a data de quando apareceu. */
export async function guardarImagens(postId: number, imagens: readonly ImagemNova[], agora = Date.now()): Promise<void> {
  for (const i of imagens)
    await q`INSERT INTO imagens_geradas (post_id, path, tipo, variante, formato, criada_em, conceito)
      VALUES (${postId}, ${i.path}, ${i.tipo}, ${i.variante}, ${i.formato}, ${agora}, ${i.conceito ? JSON.stringify(i.conceito) : null}) ON CONFLICT (path) DO NOTHING`;
}

export const idDaImagem = async (path: string): Promise<number | null> =>
  (await primeira(q<{ id: number }>`SELECT id FROM imagens_geradas WHERE path = ${path}`))?.id ?? null;

/** Uma imagem do fluxo de posts como a Biblioteca mostra. `conversaId` é a conversa do usuário que trabalhou no post, se houver. */
export interface ImagemGerada {
  id: number;
  postId: number;
  path: string;
  url: string;
  tipo: TipoImagem;
  variante: number | null;
  formato: "feed" | "stories";
  headline: string | null;
  tema: string | null;
  angulo: string | null;
  conversaId: string | null;
  criadaEm: number;
  pasta: PastaDaImagem;
  /** O resumo do conceito da variação, para a equipe. Null nas imagens de antes do diretor de arte, na story e na foto. */
  conceito: string | null;
}

/** Onde a imagem fica na Biblioteca: a escolhida do post, uma opção ainda sem escolha, ou o que sobrou. */
export type PastaDaImagem = "selecionada" | "aberta" | "descartada";

/**
 * A escolhida e o story dela são Selecionadas. Sem escolha, as opções da geração atual estão em aberto.
 * O resto é Descartada: as outras opções, as rodadas anteriores e o story de uma escolha trocada.
 */
export function pastaDa(imagem: { path: string; tipo: TipoImagem }, post: ColunasDoPost & { story_path: string | null }): PastaDaImagem {
  const opcoes = (post.arts ? JSON.parse(post.arts) : []) as { variant: number; path: string }[];
  const escolhida = opcoes.find((a) => a.variant === post.chosen);
  if (imagem.tipo === "story") return escolhida && imagem.path === post.story_path ? "selecionada" : "descartada";
  if (escolhida) return imagem.path === escolhida.path ? "selecionada" : "descartada";
  return opcoes.some((a) => a.path === imagem.path) ? "aberta" : "descartada";
}

type LinhaDaImagem = ColunasDoPost & {
  story_path: string | null;
  id: number;
  post_id: number;
  path: string;
  tipo: TipoImagem;
  variante: number | null;
  formato: "feed" | "stories";
  headline: string | null;
  brief: string | null;
  conversa_id: string | null;
  criada_em: number;
  conceito: string | null;
};

async function imagemDa(r: LinhaDaImagem): Promise<ImagemGerada> {
  const brief = r.brief ? (JSON.parse(r.brief) as { tema?: string; angulo?: string }) : {};
  return {
    id: r.id,
    postId: r.post_id,
    path: r.path,
    url: await urlDaMidia(r.path),
    tipo: r.tipo,
    variante: r.variante,
    formato: r.formato,
    headline: headlineDo(r.headline),
    tema: brief.tema ?? null,
    angulo: brief.angulo ?? null,
    conversaId: r.conversa_id,
    criadaEm: r.criada_em,
    pasta: pastaDa(r, r),
    conceito: r.conceito ? Conceito.shape.resumo.parse(JSON.parse(r.conceito).resumo) : null,
  };
}

/** Todas as imagens geradas, da equipe inteira, as mais novas primeiro e as variações de uma geração em ordem. */
export async function imagensGeradas(userId: string): Promise<ImagemGerada[]> {
  const linhas = await q<LinhaDaImagem>`SELECT i.id, i.post_id, i.path, i.tipo, i.variante, i.formato, i.criada_em, i.conceito, p.headline, p.brief, p.arts, p.chosen, p.story_path,
      (SELECT c.id FROM conversas c WHERE c.post_id = p.id AND c.user_id = ${userId} AND c.apagada_em IS NULL ORDER BY c.updated_at DESC LIMIT 1) AS conversa_id
    FROM imagens_geradas i JOIN posts p ON p.id = i.post_id ORDER BY i.criada_em DESC, i.id`;
  return emOrdem(linhas, imagemDa);
}

export async function imagemGerada(id: number): Promise<ImagemGerada | null> {
  const linha = await primeira(q<LinhaDaImagem>`SELECT i.id, i.post_id, i.path, i.tipo, i.variante, i.formato, i.criada_em, i.conceito, p.headline, p.brief, p.arts, p.chosen, p.story_path, NULL AS conversa_id
    FROM imagens_geradas i JOIN posts p ON p.id = i.post_id WHERE i.id = ${id}`);
  return linha && imagemDa(linha);
}

export type StatusFila = "pending" | "publishing" | "done" | "failed" | "cancelled";

/** Uma linha da fila de publicação que ainda não saiu. */
export interface Agendamento {
  id: number;
  fonte: Fonte;
  headline: string | null;
  pilar: Pilar | null;
  tipo: TipoMidia;
  publicarEm: string;
  status: Exclude<StatusFila, "done" | "cancelled">;
  erro: string | null;
  capa: string | null;
}

/** Arte do estúdio não tem headline nem pilar aqui; a peça pronta mostra o tema e o pilar da leitura. Fora do post, a capa é o JPEG que vai sair. */
export async function agendamentos(): Promise<Agendamento[]> {
  const linhas = await q<
    ColunasDoPost &
      ColunasDaFonte & {
        id: number;
        media_type: TipoMidia;
        publish_at: string;
        status: Agendamento["status"];
        error: string | null;
        jpeg_path: string;
        headline: string | null;
        pilar: Pilar | null;
      }
  >`SELECT q.id, q.post_id, q.arte_id, q.peca_id, q.media_type, q.publish_at, q.status, q.error, q.jpeg_path,
      COALESCE(p.headline, pp.tema) AS headline, COALESCE(p.pilar, pp.pilar) AS pilar, p.arts, p.chosen
    FROM queue q LEFT JOIN posts p ON p.id = q.post_id LEFT JOIN pecas_prontas pp ON pp.id::text = q.peca_id
    WHERE q.status IN ('pending', 'publishing', 'failed') ORDER BY q.publish_at`;
  return emOrdem(linhas, async (r) => ({
    id: r.id,
    fonte: fonteDa(r),
    headline: headlineDo(r.headline),
    pilar: r.pilar,
    tipo: r.media_type,
    publicarEm: isoDoUtc(r.publish_at),
    status: r.status,
    erro: r.error,
    capa: r.post_id !== null ? await capaDo(r) : await urlDaMidia(r.jpeg_path),
  }));
}

/** Uma mídia que saiu no Instagram. */
export interface Publicacao {
  id: number;
  fonte: Fonte;
  headline: string | null;
  pilar: Pilar | null;
  tipo: TipoMidia;
  permalink: string | null;
  publicadaEm: string;
  capa: string | null;
}

export async function publicacoesRecentes(limite = 50): Promise<Publicacao[]> {
  const linhas = await q<
    ColunasDoPost &
      ColunasDaFonte & {
        id: number;
        media_type: TipoMidia;
        permalink: string | null;
        published_at: string;
        headline: string | null;
        pilar: Pilar | null;
        peca_arquivo: string | null;
      }
  >`SELECT u.id, u.post_id, u.arte_id, u.peca_id, u.media_type, u.permalink, u.published_at,
      COALESCE(p.headline, pp.tema) AS headline, COALESCE(p.pilar, pp.pilar) AS pilar, p.arts, p.chosen, pp.arquivo AS peca_arquivo
    FROM publicacoes u LEFT JOIN posts p ON p.id = u.post_id LEFT JOIN pecas_prontas pp ON pp.id::text = u.peca_id
    ORDER BY u.published_at DESC LIMIT ${limite}`;
  return emOrdem(linhas, async (r) => ({
    id: r.id,
    fonte: fonteDa(r),
    headline: headlineDo(r.headline),
    pilar: r.pilar,
    tipo: r.media_type,
    permalink: r.permalink,
    publicadaEm: isoDoUtc(r.published_at),
    capa: r.peca_arquivo ? await urlDaMidia(r.peca_arquivo) : await capaDo(r),
  }));
}

/**
 * Meia-noite de hoje em São Paulo, em epoch ms. O Brasil não tem horário de verão
 * desde 2019, então o fuso é sempre -03:00.
 */
export function inicioDoDia(agora = Date.now()): number {
  const dia = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(agora);
  return Date.parse(`${dia}T00:00:00-03:00`);
}

/** Uma tarefa que terminou, bem ou mal. */
export interface TarefaFeita {
  id: string;
  conversaId: string;
  botId: BotId;
  pedido: string;
  status: "concluida" | "falhou";
  resumo: string | null;
  erro: string | null;
  terminadaEm: number;
}

/** Tarefas terminadas nas conversas do usuário, no intervalo [desde, ate), mais recentes primeiro. */
export async function tarefasFeitas(userId: string, desde: number, ate: number, limite = 100): Promise<TarefaFeita[]> {
  const linhas = await q<{
    id: string;
    conversa_id: string;
    bot_id: BotId;
    pedido: string;
    status: TarefaFeita["status"];
    resumo: string | null;
    erro: string | null;
    atualizada_em: number;
  }>`SELECT t.id, t.conversa_id, t.bot_id, t.pedido, t.status, t.resumo, t.erro, t.atualizada_em
    FROM tarefas t JOIN conversas c ON c.id = t.conversa_id
    WHERE c.user_id = ${userId} AND c.apagada_em IS NULL AND t.status IN ('concluida', 'falhou')
      AND t.atualizada_em >= ${desde} AND t.atualizada_em < ${ate}
    ORDER BY t.atualizada_em DESC LIMIT ${limite}`;
  return linhas.map((r) => ({
    id: r.id,
    conversaId: r.conversa_id,
    botId: r.bot_id,
    pedido: r.pedido,
    status: r.status,
    resumo: r.resumo,
    erro: r.erro,
    terminadaEm: r.atualizada_em,
  }));
}

/** Tarefa na fila ou em andamento, com a última mensagem do especialista para mostrar o passo atual. */
export interface TarefaEmCurso {
  id: string;
  conversaId: string;
  botId: BotId;
  pedido: string;
  status: "na_fila" | "trabalhando";
  criadaEm: number;
  ultima: UIMessage | null;
}

export async function tarefasEmCurso(userId: string): Promise<TarefaEmCurso[]> {
  const linhas = await q<{
    id: string;
    conversa_id: string;
    bot_id: BotId;
    pedido: string;
    status: TarefaEmCurso["status"];
    criada_em: number;
    mensagens: string;
  }>`SELECT t.id, t.conversa_id, t.bot_id, t.pedido, t.status, t.criada_em, t.mensagens
    FROM tarefas t JOIN conversas c ON c.id = t.conversa_id
    WHERE c.user_id = ${userId} AND c.apagada_em IS NULL AND t.status IN ('na_fila', 'trabalhando') ORDER BY t.criada_em DESC`;
  return linhas.map((r) => {
    const mensagens = JSON.parse(r.mensagens) as UIMessage[];
    return {
      id: r.id,
      conversaId: r.conversa_id,
      botId: r.bot_id,
      pedido: r.pedido,
      status: r.status,
      criadaEm: r.criada_em,
      ultima: mensagens.findLast((m) => m.role === "assistant") ?? null,
    };
  });
}

/** Um publicar_agora ou agendar_publicacao parado em approval-requested numa conversa do usuário. */
export interface AprovacaoPendente {
  conversaId: string;
  titulo: string;
  acao: "publicar_agora" | "agendar_publicacao";
  tipo: TipoMidia | null;
  publicarEm: string | null;
  headline: string | null;
  pilar: Pilar | null;
  capa: string | null;
}

export async function aprovacoesPendentes(userId: string): Promise<AprovacaoPendente[]> {
  // O LIKE só poupa o JSON.parse das conversas sem nenhum pedido em aberto; o filtro de verdade é o das partes.
  const linhas = await q<
    ColunasDoPost & {
      id: string;
      titulo: string | null;
      mensagens: string;
      headline: string | null;
      pilar: Pilar | null;
    }
  >`SELECT c.id, c.titulo, c.mensagens, p.headline, p.pilar, p.arts, p.chosen
    FROM conversas c LEFT JOIN posts p ON p.id = c.post_id
    WHERE c.user_id = ${userId} AND c.apagada_em IS NULL AND c.mensagens LIKE '%approval-requested%' ORDER BY c.updated_at DESC`;
  type ParteLida = { type: string; state?: string; input?: { media_type?: TipoMidia; publish_at?: string; peca_pronta_id?: string } };
  const porConversa = await emOrdem(linhas, async (r) => {
    const pedidos = (JSON.parse(r.mensagens) as { parts: ParteLida[] }[])
      .flatMap((m) => m.parts)
      .filter((p) => (p.type === "tool-publicar_agora" || p.type === "tool-agendar_publicacao") && p.state === "approval-requested");
    const capa = pedidos.some((p) => !p.input?.peca_pronta_id) ? await capaDo(r) : null;
    return emOrdem(pedidos, async (p): Promise<AprovacaoPendente> => {
      const base = {
        conversaId: r.id,
        titulo: r.titulo ?? "Conversa nova",
        acao: p.type.slice(5) as AprovacaoPendente["acao"],
        tipo: p.input?.media_type ?? null,
        publicarEm: p.input?.publish_at ?? null,
      };
      const pecaId = p.input?.peca_pronta_id;
      if (!pecaId) return { ...base, headline: headlineDo(r.headline), pilar: r.pilar, capa };
      const peca = await primeira(q<{ tema: string; pilar: Pilar; arquivo: string }>`SELECT tema, pilar, arquivo FROM pecas_prontas WHERE id::text = ${pecaId}`);
      return { ...base, headline: peca?.tema ?? null, pilar: peca?.pilar ?? null, capa: peca ? await urlDaMidia(peca.arquivo) : null };
    });
  });
  return porConversa.flat();
}

/** GET /api/atividade/agora */
export interface Agora {
  trabalhando: TarefaEmCurso[];
  esperando: AprovacaoPendente[];
  concluidas: TarefaFeita[];
}

/** GET /api/atividade/historico */
export interface Historico {
  tarefas: TarefaFeita[];
  publicacoes: Publicacao[];
}
