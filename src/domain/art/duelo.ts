import { z } from "zod";
import { MODELO_DE_TEXTO } from "../../openai";
import { custoDe } from "../precos";
import { custoEstimadoDaArte, PEDIDOS_DE_EXEMPLO, type PedidoDeExemplo } from "./comparar";
import type { Qualidade } from "./generate";

/** Os 10 pedidos do teste contra o ChatGPT: os 5 de exemplo e 5 posts reais da @emvidros, todos no feed 4:5. */
export const PEDIDOS_DO_DUELO: readonly PedidoDeExemplo[] = [
  ...PEDIDOS_DE_EXEMPLO,
  {
    titulo: "Consciência Negra",
    brief: {
      pilar: "MARCA",
      tema: "Consciência Negra — homenagem respeitosa à história, cultura, luta e contribuições da população negra",
      angulo: "Valorizar história, cultura, luta e contribuições sem tom oportunista ou comercial; abordagem tipográfica e simbólica, sem representar pessoas, produto ou obra",
      precisaFotoReal: false,
    },
    headline: "História, cultura, luta e contribuições negras",
  },
  {
    titulo: "Temperado ou comum",
    brief: {
      pilar: "AUTORIDADE",
      tema: "Diferença entre vidro temperado e vidro comum",
      angulo:
        "Explicar de forma clara e direta a diferença entre os dois, com foco em especificação e uso, sem exageros nem afirmações técnicas não verificadas; orientar que a escolha depende da aplicação e da norma pertinente.",
      precisaFotoReal: false,
    },
    headline: "Temperado quebra em grãos; comum, em lâminas",
    apoio: "A escolha depende da aplicação e da norma pertinente.",
  },
  {
    titulo: "Feriado de 20/11",
    brief: {
      pilar: "MARCA",
      tema: "Comunicado de funcionamento no feriado de 20 de novembro",
      angulo:
        "Tipográfico, respeitoso e institucional. Deixar a referência à Consciência Negra sutil, sem explorar a causa; informar com clareza que todas as unidades estarão fechadas em 20/11 e voltam normalmente no sábado, 21/11. Sem pessoas, produtos ou obras.",
      precisaFotoReal: false,
    },
    headline: "Todas as unidades fecham em 20/11",
    apoio: "Dia da Consciência Negra. Retomamos normalmente no sábado, 21/11.",
  },
  {
    titulo: "12 anos",
    brief: {
      pilar: "MARCA",
      tema: "12 anos do Grupo EM Vidros — aniversário em 22/11/2026",
      angulo: "Mensagem emocionante e grata, celebrando a trajetória e agradecendo a clientes, colaboradores e parceiros.",
      precisaFotoReal: false,
    },
    headline: "12 anos de EM Vidros, construídos juntos",
    apoio: "Agradecemos a clientes, colaboradores e parceiros por fazerem parte desta trajetória.",
  },
  {
    titulo: "Feriado municipal",
    brief: {
      pilar: "MARCA",
      publico: "vidraceiro",
      tema: "Comunicado de funcionamento por feriado municipal: unidades de Ananindeua-PA, Teresina-PI e São Luís-MA fechadas; Raposa-MA, Imperatriz-MA, Santa Inês-MA e Bacabal-MA funcionando normalmente",
      angulo: "Aviso claro e tipográfico, destacando separadamente unidades fechadas e unidades com funcionamento normal; sem representar loja, produto ou pessoas",
      precisaFotoReal: false,
    },
    headline: "Fechadas: Ananindeua/Teresina/São Luís | abertas: Raposa/Imperatriz/Santa Inês/Bacabal",
  },
];

/** "01" a "10": o número de um pedido nos nomes dos arquivos. */
export const numeroDoPedido = (indice: number) => String(indice + 1).padStart(2, "0");

/** O pedido ao ChatGPT como alguém da equipe escreveria: os mesmos fatos que o app recebe, sem ajuda nem desvantagem. */
export function promptDoChatgpt(pedido: PedidoDeExemplo, temAncora: boolean): string {
  const { tema, angulo, publico } = pedido.brief;
  const textos = [`- Título: "${pedido.headline}"`, pedido.apoio && `- Linha de apoio: "${pedido.apoio}"`].filter(Boolean).join("\n");
  const partes = [
    "Crie um post para o feed do Instagram da EM Vidros, distribuidora de vidro plano e alumínio. Formato 4:5, na vertical (1080x1350).",
    [`Tema: ${tema}`, angulo && `Ângulo: ${angulo}`, publico && `Público: ${publico}`].filter(Boolean).join("\n"),
    `Escreva na arte exatamente estes textos, com esta grafia, e nenhum outro:\n${textos}`,
    "Use as cores da marca: teal #2F646A e #63B5AF, branco, off-white #F0EFEA e cinzas. Não coloque logo, porque a logo entra depois.",
    temAncora && "Use a imagem anexada como referência visual.",
  ];

  return partes.filter(Boolean).join("\n\n");
}

/** O roteiro do lado do ChatGPT: um prompt por pedido, com a âncora a anexar e o nome do arquivo a salvar. */
export function roteiroDoChatgpt(itens: readonly { numero: string; pedido: PedidoDeExemplo; ancora: string | null; salvarComo: string }[]): string {
  const blocos = itens.map(({ numero, pedido, ancora, salvarComo }) => {
    const anexo = ancora ? `Anexe \`${ancora}\`, cole o texto e salve a imagem como \`${salvarComo}\`.` : `Sem imagem para anexar. Cole o texto e salve a imagem como \`${salvarComo}\`.`;
    return `## ${numero}. ${pedido.titulo}\n\n${anexo}\n\n\`\`\`text\n${promptDoChatgpt(pedido, ancora !== null)}\n\`\`\``;
  });

  return `# Contra o ChatGPT

Uma conversa nova para cada pedido. Baixe a primeira imagem que o ChatGPT fizer, sem pedir ajuste, e salve nesta pasta com o nome indicado.

${blocos.join("\n\n")}
`;
}

/**
 * O custo de um pedido: o diretor de arte, a imagem e uma leitura. No pior caso a grafia erra, e vêm a segunda imagem
 * e a segunda leitura. A chamada de texto é uma margem, não medida: 20 mil tokens de entrada e 4 mil de saída.
 */
export function estimativaDoPedido(qualidade: Qualidade) {
  const imagem = custoEstimadoDaArte(qualidade);
  const texto = custoDe({ modelo: MODELO_DE_TEXTO, entrada: 20_000, saida: 4_000 });
  if (texto === null) throw new Error(`${MODELO_DE_TEXTO} está fora da tabela de preços: não há como estimar.`);

  return { imagem, texto, esperado: imagem + 2 * texto, pior: 2 * imagem + 3 * texto };
}

/**
 * Uma chamada no livro de custos. `reservada`: a imagem começou e a resposta não voltou, e conta pela estimativa,
 * porque um processo que caiu no meio pode ter gastado. `estimada`: a resposta veio sem o consumo.
 */
export const LinhaDeCusto = z.object({
  id: z.string(),
  em: z.string(),
  chamada: z.enum(["imagem", "texto"]),
  estado: z.enum(["reservada", "medida", "estimada"]),
  custo: z.number().nonnegative(),
});
export type LinhaDeCusto = z.infer<typeof LinhaDeCusto>;

export const LivroDeCustos = z.object({ linhas: z.array(LinhaDeCusto) });
export type LivroDeCustos = z.infer<typeof LivroDeCustos>;

export const custoAcumulado = (livro: LivroDeCustos) => livro.linhas.reduce((soma, linha) => soma + linha.custo, 0);

export type Cabe = { cabe: true } | { cabe: false; resta: number };

/** Uma chamada só começa se o custo acumulado mais a estimativa dela não passa do teto. */
export const cabeNoTeto = (o: { acumulado: number; estimativa: number; teto: number }): Cabe =>
  o.acumulado + o.estimativa <= o.teto ? { cabe: true } : { cabe: false, resta: Math.max(0, o.teto - o.acumulado) };

export type Lado = "A" | "B";

/** O lado em que a nossa arte fica no par: depende só da semente e do número, para um par novo não embaralhar os outros. */
export function ladoDoNosso(semente: number, numero: string): Lado {
  let estado = (semente + Math.imul(Number(numero), 0x9e3779b9)) >>> 0;
  estado = Math.imul(estado ^ (estado >>> 15), estado | 1);
  estado ^= estado + Math.imul(estado ^ (estado >>> 7), estado | 61);
  const sorteio = ((estado ^ (estado >>> 14)) >>> 0) / 4_294_967_296;

  return sorteio < 0.5 ? "A" : "B";
}
