import sharp from "sharp";
import { z } from "zod";
import { dentroDosLimites, FORMATOS, LIMITES, type Camada, type Formato } from "./camadas";
import type { Peso } from "./fontes";
import type { Ia } from "./ia";

/** O que o modelo de visão devolve de cada bloco desenhado numa arte pronta. */
export const BlocoLido = z.object({
  tipo: z.enum(["texto", "logo"]),
  texto: z.string().describe("O texto exato do bloco, com cada quebra de linha da arte como \\n. Vazio para logo."),
  x: z.number().describe("Borda esquerda da tinta do bloco, em px da imagem."),
  y: z.number().describe("Topo das maiúsculas da primeira linha, em px."),
  largura: z.number().describe("Largura da tinta do bloco, em px."),
  altura: z.number().describe("Do topo das maiúsculas da primeira linha até o pé das letras da última, em px."),
  linhas: z.number().int(),
  cor: z.string().describe("Cor da letra em hex #RRGGBB."),
  peso: z.number().int().describe("De 100 a 900."),
  familia: z.enum(["serifa", "sem-serifa"]),
  alinhamento: z.enum(["esquerda", "centro", "direita"]),
});
export type BlocoLido = z.infer<typeof BlocoLido>;
export const LeituraDaArte = z.object({ blocos: z.array(BlocoLido) });

type Caixa = { x: number; y: number; largura: number; altura: number };

/** A arte em RGB cru, um byte por canal. */
export interface Pixels {
  dados: Buffer;
  largura: number;
  altura: number;
}

const COR = /^#[0-9A-Fa-f]{6}$/;
const rgb = (cor: string) => [1, 3, 5].map((i) => parseInt(cor.slice(i, i + 2), 16)) as [number, number, number];
const limitar = (v: number, minimo: number, maximo: number) => Math.min(maximo, Math.max(minimo, Math.round(v)));

/** Pixels perto da cor da letra num retângulo, para saber se a tinta continua além da caixa que o modelo deu. */
function tintaEm({ dados, largura, altura }: Pixels, [r, g, b]: [number, number, number], x0: number, x1: number, y0: number, y1: number): number {
  let n = 0;
  for (let y = Math.max(0, y0); y < Math.min(altura, y1); y++)
    for (let x = Math.max(0, x0); x < Math.min(largura, x1); x++) {
      const i = (y * largura + x) * 3;
      if (Math.abs(dados[i]! - r) + Math.abs(dados[i + 1]! - g) + Math.abs(dados[i + 2]! - b) < 90) n++;
    }
  return n;
}

/**
 * O modelo erra a borda da caixa em até uns 50 px e às vezes corta o fim da linha. Cada lado cresce de 4 em 4 px
 * enquanto ainda há tinta da cor da letra logo adiante: 16 px na horizontal pulam o espaço entre letras e palavras.
 */
export function ajustarCaixa(px: Pixels, caixa: Caixa, cor: string): Caixa {
  let x = limitar(caixa.x, 0, px.largura - 1);
  let y = limitar(caixa.y, 0, px.altura - 1);
  let w = limitar(caixa.largura, 1, px.largura - x);
  let h = limitar(caixa.altura, 1, px.altura - y);
  if (!COR.test(cor)) return { x, y, largura: w, altura: h };
  const c = rgb(cor);
  for (let i = 0; i < 40 && tintaEm(px, c, x + w, x + w + 16, y, y + h) > 2; i++) w += 4;
  for (let i = 0; i < 40 && tintaEm(px, c, x - 16, x, y, y + h) > 2; i++) (x -= 4), (w += 4);
  for (let i = 0; i < 20 && tintaEm(px, c, x, x + w, y + h, y + h + 4) > 2; i++) h += 4;
  for (let i = 0; i < 20 && tintaEm(px, c, x, x + w, y - 4, y) > 2; i++) (y -= 4), (h += 4);
  return { x, y, largura: w, altura: h };
}

/** Máscara de um canal do tamanho da arte: 255 onde apagar, com `margem` px em volta de cada caixa. */
export function mascaraDas(caixas: readonly Caixa[], largura: number, altura: number, margem = 10): Buffer {
  const furo = Buffer.alloc(largura * altura);
  for (const c of caixas) {
    const x0 = limitar(c.x - margem, 0, largura);
    const x1 = limitar(c.x + c.largura + margem, 0, largura);
    for (let y = limitar(c.y - margem, 0, altura); y < limitar(c.y + c.altura + margem, 0, altura); y++) furo.fill(255, y * largura + x0, y * largura + x1);
  }
  return furo;
}

/** Logo com teal na tinta é a colorida; sem teal, a branca. */
function varianteDoLogo({ dados, largura }: Pixels, c: Caixa): "cor" | "branca" {
  let teal = 0;
  let total = 0;
  for (let y = c.y; y < c.y + c.altura; y++)
    for (let x = c.x; x < c.x + c.largura; x++) {
      const i = (y * largura + x) * 3;
      const [r, g, b] = [dados[i]!, dados[i + 1]!, dados[i + 2]!];
      total++;
      if (g - r > 30 && b - r > 30) teal++;
    }
  return total > 0 && teal / total > 0.03 ? "cor" : "branca";
}

/**
 * Do bloco lido para a camada do editor. O tamanho sai da altura da tinta: a primeira linha conta do topo das
 * maiúsculas (0,7 do tamanho) e a última vai até o pé das descendentes (mais 0,25). A camada começa acima da
 * tinta, onde a caixa da linha começa: metade da entrelinha menos a distância da maiúscula ao topo da fonte.
 */
export function camadaDoBloco(b: BlocoLido & Caixa, px: Pixels, i: number): Camada | null {
  if (b.tipo === "logo") {
    if (b.largura < LIMITES.largura.logo[0]) return null;
    return dentroDosLimites({ id: `logo-${i}`, tipo: "logo", variante: varianteDoLogo(px, b), x: b.x, y: b.y, largura: b.largura });
  }
  const texto = b.texto.trim();
  if (!texto || !COR.test(b.cor)) return null;
  const linhas = Math.max(1, b.linhas, texto.split("\n").length);
  const serifa = b.familia === "serifa";
  const entrelinha = linhas > 1 ? 1.15 : 1.2;
  const tamanho = limitar(b.altura / ((linhas - 1) * entrelinha + 0.95), ...LIMITES.tamanho);
  // As quebras da arte já vêm no texto como \n. A folga larga evita que a fonte do editor, mais larga que a pintada, quebre a linha de novo.
  const largura = Math.round(b.largura * 1.3 + 16);
  const sobra = largura - b.largura;
  const x = b.alinhamento === "centro" ? b.x - sobra / 2 : b.alinhamento === "direita" ? b.x - sobra : b.x;
  return dentroDosLimites({
    id: `texto-${i}`,
    tipo: "texto",
    texto,
    fonte: serifa ? "Playfair Display" : "Poppins",
    peso: (limitar(b.peso / 100, serifa ? 4 : 1, 9) * 100) as Peso,
    tamanho,
    entrelinha,
    cor: b.cor.toUpperCase(),
    alinhamento: b.alinhamento,
    x,
    y: b.y - tamanho * (entrelinha / 2 - 0.32),
    largura,
  });
}

/** Quanto da área de `a` está dentro de `b`. */
function fracaoDentro(a: Caixa, b: Caixa): number {
  const w = Math.min(a.x + a.largura, b.x + b.largura) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.altura, b.y + b.altura) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? (w * h) / (a.largura * a.altura) : 0;
}

const cinza = (largura: number, altura: number) => ({ raw: { width: largura, height: altura, channels: 1 as const } });

/**
 * Uma arte pronta, com texto e logo pintados, vira cena limpa e camadas editáveis, como o Canva faz com uma imagem.
 * O modelo de visão lista os blocos, o modelo de imagem apaga a área deles e só essa área volta para a arte:
 * ele redesenha a imagem inteira, então o que fica fora da máscara sai da original, intacto.
 */
export async function decomporArte(ia: Pick<Ia, "lerArte" | "apagarAreas">, imagem: Uint8Array, formato: Formato): Promise<{ cena: Uint8Array; camadas: Camada[] }> {
  const { largura, altura } = FORMATOS[formato];
  const base = await sharp(imagem).resize(largura, altura, { fit: "cover" }).removeAlpha().jpeg({ quality: 95 }).toBuffer();
  const px: Pixels = { dados: await sharp(base).raw().toBuffer(), largura, altura };
  const lidos = (await ia.lerArte(base)).filter((b) => b.largura > 4 && b.altura > 4 && b.x < largura && b.y < altura).slice(0, 30);
  if (lidos.length === 0) return { cena: base, camadas: [] };

  const ajustados = lidos.map((b) => ({ ...b, ...ajustarCaixa(px, b, b.tipo === "texto" ? b.cor : "") }));
  const logos = ajustados.filter((b) => b.tipo === "logo");
  const blocos = ajustados.filter((b) => b.tipo === "logo" || !logos.some((l) => fracaoDentro(b, l) > 0.6));
  // O modelo apaga uma área 8 px maior do que a que volta para a arte: ele desenha uma linha onde a máscara acaba,
  // e essa linha fica de fora do remendo.
  const apagada = await ia.apagarAreas(base, mascaraDas(blocos, largura, altura, 18), formato);
  const borda = await sharp(mascaraDas(blocos, largura, altura, 10), cinza(largura, altura)).blur(3).toColourspace("b-w").raw().toBuffer();
  // O resize vai num passo só dele: no mesmo pipeline do joinChannel, o sharp perde o alfa e a arte apagada cobre tudo.
  const noTamanho = await sharp(apagada).resize(largura, altura, { fit: "fill" }).removeAlpha().toBuffer();
  const remendo = await sharp(noTamanho).joinChannel(borda, cinza(largura, altura)).png().toBuffer();
  const cena = await sharp(base).composite([{ input: remendo }]).jpeg({ quality: 92 }).toBuffer();

  const camadas = blocos.flatMap((b, i) => camadaDoBloco(b, px, i) ?? []);
  // O logo fica por cima, como nas artes que o estúdio monta.
  return { cena, camadas: [...camadas.filter((c) => c.tipo !== "logo"), ...camadas.filter((c) => c.tipo === "logo")] };
}
