import { z } from "zod";
import { PAPEIS_DO_BLOCO, type Bloco, type Brief } from "../art/pipeline";
import { VOZ } from "../brand";
import { validarLegenda, validarTextoDaArte, temErro, formatarProblemas, type FonteDoTexto, type Problema } from "../brand/validate";
import { linhaDosDiasDaSemana } from "../dias";
import { MODELO_DE_TEXTO, openai } from "../../openai";
import { comoExemplos, postsDaMarca } from "../historico";
import { chamadaDoPublico, publicoDoBrief, quemEOPublico } from "../publico";

const exemplos = async () => comoExemplos(await postsDaMarca().catch(() => []));

/** Os exemplos aprovados mostram o tom da marca. A chamada deles pode ser de outro público. */
const SO_O_TOM = "Os exemplos abaixo valem para o tom. A chamada segue o público acima, não a deles.";

/**
 * Gera, valida contra o checklist do capítulo 16 e devolve para reescrita quando
 * há erro. Duas tentativas: o modelo erra a norma com frequência suficiente para
 * compensar o retry, e raramente erra duas vezes a mesma regra depois de vê-la.
 * O `prompt` começa pela parte fixa e termina no brief: a OpenAI reaproveita do cache o começo igual entre posts.
 */
async function gerarValidando(
  system: string,
  prompt: string,
  validar: (saida: string) => Problema[],
  cacheKey: string,
  tentativas = 2,
): Promise<{ texto: string; problemas: Problema[] }> {
  let previousId: string | undefined;
  let texto = "";
  let problemas: Problema[] = [];

  for (let i = 0; i < tentativas; i++) {
    const r = await (await openai()).responses.create({
      model: MODELO_DE_TEXTO,
      instructions: system,
      input:
        i === 0
          ? prompt
          : `A versão anterior viola o brandbook:\n${formatarProblemas(problemas)}\n\nReescreva corrigindo TODOS os itens marcados como [erro]. Mesmo brief, mesma intenção. Responda só o texto final.`,
      previous_response_id: previousId,
      prompt_cache_key: cacheKey,
      store: true,
    });
    previousId = r.id;
    texto = r.output_text.trim();
    problemas = validar(texto);
    if (!temErro(problemas)) break;
  }
  return { texto, problemas };
}

const SYSTEM_TEXTO = () =>
  [
    "Você escreve o texto do Instagram da EM Vidros. O brandbook abaixo é normativo:",
    'onde ele diz "nunca", é nunca. Você será validado por código contra o checklist do capítulo 16.',
    VOZ(),
  ].join("\n");

const TextoGerado = z.object({
  headline: z.string(),
  apoio: z.string().nullish(),
  blocos: z.array(z.object({ papel: z.enum(PAPEIS_DO_BLOCO), texto: z.string() })).nullish(),
});

/** O JSON que o modelo devolve, ou null quando não é o texto da arte. */
function lerTextoGerado(saida: string): { headline: string; apoio: string; blocos: Bloco[] } | null {
  try {
    const lido = TextoGerado.safeParse(JSON.parse(saida.replace(/```json?|```/g, "").trim()));
    return lido.success ? { headline: lido.data.headline, apoio: lido.data.apoio ?? "", blocos: lido.data.blocos ?? [] } : null;
  } catch {
    return null;
  }
}

const BLOCOS = `Além da headline e do apoio, escreva blocos só quando o pedido traz informação que não cabe nos dois, como num aviso de funcionamento ou numa data comemorativa com dia e lugar. Cada bloco tem um papel: chamada (uma ou duas palavras acima do título, como Comunicado), data (o dia com o dia da semana, como Terça-feira, 08/12), corpo (uma ou duas frases), lista (as unidades ou os itens, separados por vírgula), destaque (a exceção ou o dado que não pode passar batido) e nota (a frase final). A arte inteira cabe em 40 palavras, e todo número sai do pedido. Sem informação extra, blocos é uma lista vazia.

No aviso, fale com o cliente como a equipe fala no balcão: "Atenção, clientes", frases inteiras na primeira pessoa do plural, o dia da semana junto da data, as unidades com a sigla do estado e, quando o pedido diz o que continua funcionando, uma última frase com isso. Nunca afirme o funcionamento de uma unidade que o pedido não citou. Dois avisos que o comercial aprovou:
- Comunicado. Atenção, clientes! Excepcionalmente neste sábado, dia 12/12, fecharemos nossas unidades de São Luís e Raposa às 11h.
- Comunicado. Feriado municipal. Terça-feira, 08/12. Em razão do feriado municipal, no dia 08/12, nossas unidades de Ananindeua/PA, Teresina/PI e São Luís/MA estarão fechadas. Exceção: a expedição da Raposa/MA funcionará normalmente. As demais unidades funcionarão normalmente.`;

/**
 * Texto da arte (GLOSSARY): a headline, o apoio e os blocos que vão DENTRO da arte, sempre gerados antes da imagem
 * (PRD §3.3). `pedido` são as palavras da pessoa, fonte dos fatos junto com o brief. `agora` dá o ano das datas sem ano.
 */
export async function definirHeadline(
  brief: Brief,
  formato: string,
  pedido?: string,
  agora = Date.now(),
): Promise<{ headline: string; apoio: string; blocos: Bloco[]; problemas: Problema[] }> {
  const publico = publicoDoBrief(brief);
  const fonte = fonteDoTexto(brief, pedido, agora);
  const diasDaSemana = linhaDosDiasDaSemana(fonte.texto, fonte.ano);
  const { texto, problemas } = await gerarValidando(
    SYSTEM_TEXTO(),
    `Gere o texto que vai DENTRO da arte, em JSON: {"headline": "...", "apoio": "...", "blocos": [{"papel": "...", "texto": "..."}]}.
Headline curto e concreto, português impecável, no máximo 8 palavras. Apoio: 1 linha (em stories, vazio).
${BLOCOS}
A arte não precisa de chamada de venda. Se o apoio levar uma, ela segue o público do brief.
Emoji é proibido na arte (§11.2). Unidades como "10 mm", "6, 8 e 10 mm". Responda SÓ o JSON.
${SO_O_TOM}${await exemplos()}

Brief: ${JSON.stringify({ ...brief, publico })}. Formato: ${formato}.${pedido ? `\nPedido da pessoa: ${pedido}` : ""}${diasDaSemana ? `\n${diasDaSemana}` : ""}
${quemEOPublico(publico)}
${chamadaDoPublico(publico)}`,
    (saida) => {
      const lido = lerTextoGerado(saida);
      if (!lido) return [{ regra: "formato", severidade: "erro", detalhe: "resposta não é o JSON do texto da arte." }];
      return validarTextoDaArte(lido, { publico, fonte });
    },
    "em-vidros-headline",
  );

  const lido = lerTextoGerado(texto);
  if (!lido) throw new Error("O modelo não devolveu o texto da arte em JSON.");
  return { ...lido, problemas };
}

/** O pedido e os fatos do brief, de onde todo número da arte sai. O ano é o da data do brief, ou o de hoje em São Paulo. */
function fonteDoTexto(brief: Brief, pedido: string | undefined, agora: number): FonteDoTexto {
  const [ano, mes, dia] = brief.data?.split("-") ?? [];
  const dataDoBrief = ano && mes && dia ? `${dia}/${mes}/${ano}` : undefined;
  const texto = [pedido, brief.tema, brief.angulo, brief.data, dataDoBrief].filter(Boolean).join("\n");

  return { texto, ano: Number(ano) || new Date(agora - 3 * 3_600_000).getUTCFullYear() };
}

/** Legenda de publicação — SÓ quando o formato inclui Feed (US-4). */
export async function escreverLegenda(
  brief: Brief,
  headline: string,
): Promise<{ legenda: string; problemas: Problema[] }> {
  const publico = publicoDoBrief(brief);
  const semCta = brief.pilar === "MARCA";
  const { texto, problemas } = await gerarValidando(
    SYSTEM_TEXTO(),
    `Escreva a legenda do post do brief abaixo seguindo a estrutura fixa do §10.1:
gancho (1 linha, no máximo 8 palavras, sem emoji, sem pergunta genérica) → linha em branco →
corpo (2 a 4 linhas, uma ideia por linha) → linha em branco →
1 CTA, um único pedido, o do público do brief (no pilar MARCA, SEM CTA: §10.3, post do pilar MARCA não leva CTA) → linha em branco →
bloco de no máximo 5 hashtags, #EMVidros a primeira.
Responda SÓ a legenda.
${SO_O_TOM}${await exemplos()}

Brief: ${JSON.stringify({ ...brief, publico })}. Headline da arte: "${headline}". Pilar: ${brief.pilar}${semCta ? ", sem CTA" : ""}.
${quemEOPublico(publico)}${semCta ? "" : `\n${chamadaDoPublico(publico)}`}`,
    (saida) => validarLegenda(saida, { pilar: brief.pilar, publico }),
    "em-vidros-legenda",
  );

  return { legenda: texto, problemas };
}
