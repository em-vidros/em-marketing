import OpenAI, { toFile } from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import sharp from "sharp";
import { MODELO_DE_IMAGEM, MODELO_DE_TEXTO } from "../openai";
import { fetchQueConta } from "../domain/uso";
import { FORMATOS, Plano, type Formato } from "./camadas";
import { LeituraDaArte, type BlocoLido } from "./decompor";

/** Tudo o que o backend novo pede a um modelo. Os testes trocam por uma versão falsa. */
export interface Ia {
  lerReferencia(imagem: Uint8Array, tipo: string): Promise<string>;
  planejarArte(pedido: string, formato: Formato, leituras: string[]): Promise<Plano>;
  /** Devolve a cena já no tamanho final do formato, em JPEG. */
  gerarCena(prompt: string, formato: Formato): Promise<Uint8Array>;
  /** Os blocos de texto e os logos pintados numa arte pronta, com a caixa de cada um em px da imagem. */
  lerArte(imagem: Uint8Array): Promise<BlocoLido[]>;
  /** A arte redesenhada sem o que está sob a máscara (um canal do tamanho do formato, 255 onde apagar). */
  apagarAreas(imagem: Uint8Array, mascara: Uint8Array, formato: Formato): Promise<Uint8Array>;
}

/** Tamanho pedido ao modelo de imagem: mesma proporção do formato, lados múltiplos de 16. */
const TAMANHO_DA_GERACAO: Record<Formato, `${number}x${number}`> = { feed: "1024x1280", story: "1008x1792" };

/** Fração de cima da cena que fica vazia para o título e o apoio. A story tem 250 px de zona segura antes do texto. */
const TOPO_LIVRE: Record<Formato, number> = { feed: 35, story: 42 };

const comComposicao = (prompt: string, formato: Formato) =>
  `${prompt}\n\nHard composition rule: the top ${TOPO_LIVRE[formato]}% of the canvas is plain flat #F0EFEA background with nothing drawn on it. Every shape and object stays below that line. Keep the bottom-right corner empty.`;

const INSTRUCOES_DA_LEITURA = `
Você analisa artes de Instagram da EM Vidros, uma vidraçaria, que a equipe guardou como referência.
Escreva em português do Brasil a leitura da arte: os princípios que fazem ela funcionar e que outra arte pode seguir sem copiar o visual.
Cubra, quando existir na arte: o par de fontes e o contraste de peso, o tipo de imagem ou ilustração, a composição e onde fica o foco, o uso da cor, a hierarquia do texto e o tom.
Não descreva o assunto da peça nem transcreva o texto dela. Diga o princípio, não o objeto.
Até 6 frases curtas, sem lista, sem título, sem elogio.
`.trim();

const INSTRUCOES_DO_PLANO = `
Você planeja uma arte de Instagram para a EM Vidros, uma vidraçaria. A arte é uma cena gerada por IA com camadas de texto e o logo por cima.
Você devolve o prompt da cena e os textos. A cena vai sozinha para o modelo de imagem, sem esta conversa, então escreva o prompt completo.

Regras da cena:
- Nunca texto, letras, números ou logo dentro da cena.
- Deixe o terço de cima calmo e limpo, porque o título entra ali, e o canto inferior direito livre para o logo.
- Nunca uma foto que pareça registro real de obra, produto da EM Vidros, fábrica, máquina ou pessoa da empresa. Fundo abstrato, textura, cena conceitual e ilustração são permitidos.
- Visual chapado e fosco. Sem render 3D brilhante, sem reflexo especular, sem sombra projetada, sem gradiente de fundo.
- Só estas cores: #2F646A, #63B5AF, #414141, #FFFFFF, #F0EFEA, #E4E1D8, #D8D5CE, #8A8A8A.

Regras do texto:
- Título com até 8 palavras, apoio com até 16 palavras ou null. Português do Brasil, sem ponto de exclamação, sem emoji.

As leituras abaixo descrevem artes que a equipe considera bem pensadas. Siga os princípios delas, nunca copie o visual nem o assunto.
`.trim();

const INSTRUCOES_DA_DECOMPOSICAO = `
Você recebe uma arte de Instagram de {L}x{A} px. Liste cada bloco de texto e cada logo desenhados nela, para um editor recriar o texto como camada editável.
Um bloco é um parágrafo com um estilo só: título, subtítulo, rótulo, item de lista, data. Não junte estilos diferentes num bloco.
O logo é um bloco só, com o símbolo e o nome escrito junto dele, como VIDROS embaixo do símbolo da EM. Não liste esse nome como texto.
As coordenadas são em pixels da imagem, com origem no canto superior esquerdo. A caixa abraça só a tinta das letras, sem margem.
Transcreva o texto exatamente como aparece, em português, com as quebras de linha da arte.
`.trim();

const APAGAR =
  "Erase every letter, number and logo inside the transparent areas of the mask and rebuild what is behind them: continue the same texture, flat colours and shapes seamlessly. Draw no text, no letters, no numbers, no logos and no new objects. Leave everything outside the mask exactly as it is.";

/** `chave` é lida a cada pedido: a equipe pode trocar a chave com o servidor no ar. */
export function iaDaOpenAI(chave: () => Promise<string | undefined>): Ia {
  const cliente = async () => new OpenAI({ apiKey: (await chave()) ?? "", fetch: fetchQueConta("Estúdio de artes", MODELO_DE_IMAGEM) });
  return {
    async lerReferencia(imagem, tipo) {
      const resposta = await (await cliente()).responses.create({
        model: MODELO_DE_TEXTO,
        reasoning: { effort: "medium" },
        instructions: INSTRUCOES_DA_LEITURA,
        input: [
          {
            role: "user",
            content: [{ type: "input_image", detail: "high", image_url: `data:${tipo};base64,${Buffer.from(imagem).toString("base64")}` }],
          },
        ],
      });
      return resposta.output_text.trim();
    },

    async planejarArte(pedido, formato, leituras) {
      const resposta = await (await cliente()).responses.parse({
        model: MODELO_DE_TEXTO,
        reasoning: { effort: "medium" },
        instructions: `${INSTRUCOES_DO_PLANO}\n\n${leituras.map((l, i) => `Leitura ${i + 1}: ${l}`).join("\n\n") || "Nenhuma leitura ainda."}`,
        input: `Formato: ${formato}. Pedido: ${pedido}`,
        text: { format: zodTextFormat(Plano, "plano") },
      });
      if (!resposta.output_parsed) throw new Error("O modelo não devolveu o plano da arte.");
      return resposta.output_parsed;
    },

    async gerarCena(prompt, formato) {
      const resposta = await (await cliente()).images.generate({
        model: MODELO_DE_IMAGEM,
        prompt: comComposicao(prompt, formato),
        size: TAMANHO_DA_GERACAO[formato],
        quality: "medium",
        output_format: "jpeg",
      });
      const base64 = resposta.data?.[0]?.b64_json;
      if (!base64) throw new Error("O modelo de imagem não devolveu a cena.");
      const { largura, altura } = FORMATOS[formato];
      return sharp(Buffer.from(base64, "base64")).resize(largura, altura, { fit: "cover" }).jpeg({ quality: 90 }).toBuffer();
    },

    async lerArte(imagem) {
      const { width = 0, height = 0 } = await sharp(imagem).metadata();
      const resposta = await (await cliente()).responses.parse({
        model: MODELO_DE_TEXTO,
        reasoning: { effort: "medium" },
        instructions: INSTRUCOES_DA_DECOMPOSICAO.replace("{L}", String(width)).replace("{A}", String(height)),
        input: [{ role: "user", content: [{ type: "input_image", detail: "high", image_url: `data:image/jpeg;base64,${Buffer.from(imagem).toString("base64")}` }] }],
        text: { format: zodTextFormat(LeituraDaArte, "leitura") },
      });
      if (!resposta.output_parsed) throw new Error("O modelo não devolveu os blocos da arte.");
      return resposta.output_parsed.blocos;
    },

    async apagarAreas(imagem, mascara, formato) {
      const { largura, altura } = FORMATOS[formato];
      const [w, h] = TAMANHO_DA_GERACAO[formato].split("x").map(Number) as [number, number];
      // A máscara da OpenAI é transparente onde editar.
      const alfa = await sharp(mascara, { raw: { width: largura, height: altura, channels: 1 } }).negate().resize(w, h).toColourspace("b-w").raw().toBuffer();
      const png = await sharp({ create: { width: w, height: h, channels: 3, background: "#000" } }).joinChannel(alfa, { raw: { width: w, height: h, channels: 1 } }).png().toBuffer();
      const resposta = await (await cliente()).images.edit({
        model: MODELO_DE_IMAGEM,
        image: await toFile(await sharp(imagem).resize(w, h).png().toBuffer(), "arte.png", { type: "image/png" }),
        mask: await toFile(png, "mascara.png", { type: "image/png" }),
        prompt: APAGAR,
        size: TAMANHO_DA_GERACAO[formato],
        quality: "medium",
      });
      const base64 = resposta.data?.[0]?.b64_json;
      if (!base64) throw new Error("O modelo de imagem não devolveu a arte sem o texto.");
      return sharp(Buffer.from(base64, "base64")).resize(largura, altura, { fit: "fill" }).png().toBuffer();
    },
  };
}
