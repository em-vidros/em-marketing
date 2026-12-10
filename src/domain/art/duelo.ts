import { z } from "zod";
import { MODELO_DE_TEXTO } from "../../openai";
import { custoDe } from "../precos";
import type { MOLDES_DO_AVISO } from "../../v2/referencias";
import { custoEstimadoDaArte, type PedidoDeExemplo } from "./comparar";
import type { Bloco } from "./pipeline";
import type { Qualidade } from "./generate";

/** Um pedido do teste contra o ChatGPT. `molde`: o aviso ancora só neste molde, no lugar da rotação da Biblioteca. */
export type PedidoDoDuelo = PedidoDeExemplo & { molde?: (typeof MOLDES_DO_AVISO)[number] };

/**
 * Os 10 pedidos do teste contra o ChatGPT, todos no feed 4:5. O texto da arte é fixo, para o par comparar só a arte.
 * As posições 02, 04, 09 e 10 têm a imagem que a equipe fez no ChatGPT.
 */
export const PEDIDOS_DO_DUELO: readonly PedidoDoDuelo[] = [
  {
    titulo: "Espessura por aplicação",
    brief: { pilar: "AUTORIDADE", tema: "a espessura certa do vidro por aplicação", angulo: "box e guarda-corpo", precisaFotoReal: false },
    headline: "Vidro certo para cada vão",
    apoio: "Espessura, tipo e acabamento para cada aplicação.",
  },
  {
    titulo: "Páscoa",
    brief: {
      pilar: "MARCA",
      tema: "Páscoa",
      angulo: "Mensagem de fé e esperança para clientes e parceiros, em ilustração delicada",
      ocasiao: "data-comemorativa",
      precisaFotoReal: false,
    },
    headline: "Feliz Páscoa",
    blocos: [{ papel: "corpo", texto: "Ele ressuscitou! Que a alegria da Páscoa renove sua fé e encha seu coração de esperança. A EM Vidros deseja a todos uma Santa Páscoa!" }],
  },
  {
    titulo: "Mais luz no projeto",
    brief: { pilar: "MARCA", tema: "o vidro que traz luz natural para o espaço", angulo: "arquitetura residencial", precisaFotoReal: false },
    headline: "Mais luz para o espaço",
    apoio: "Vidro plano e esquadrias para o seu projeto.",
  },
  {
    titulo: "Imperatriz 174 anos",
    brief: {
      pilar: "MARCA",
      tema: "Aniversário de 174 anos de Imperatriz-MA, em 16 de julho",
      angulo: "Homenagem à cidade, com os lugares conhecidos dela",
      data: "2026-07-16",
      ocasiao: "data-comemorativa",
      precisaFotoReal: false,
    },
    headline: "Parabéns, Imperatriz!",
    apoio: "Terra de gente forte, de história e de futuro.",
    blocos: [
      { papel: "chamada", texto: "Aniversário de Imperatriz-MA" },
      { papel: "data", texto: "16 de julho" },
      { papel: "destaque", texto: "174 anos" },
    ],
  },
  {
    titulo: "Espelho sob medida",
    brief: { pilar: "MARCA", tema: "espelho cortado sob medida", angulo: "lapidação e furos conforme o projeto", precisaFotoReal: false },
    headline: "Espelho sob medida",
    apoio: "Corte, lapidação e furos conforme o projeto.",
  },
  {
    titulo: "Consciência Negra",
    brief: {
      pilar: "MARCA",
      tema: "Consciência Negra — homenagem respeitosa à história, cultura, luta e contribuições da população negra",
      angulo: "Valorizar história, cultura, luta e contribuições sem tom oportunista ou comercial; abordagem tipográfica e simbólica, sem representar pessoas, produto ou obra",
      ocasiao: "data-comemorativa",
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
      publico: "vidraceiro",
      tema: "Aviso de funcionamento no feriado de 20 de novembro, Dia da Consciência Negra: todas as unidades fechadas na sexta-feira, 20/11, e atendimento normal no sábado, 21/11",
      angulo: "Aviso direto ao cliente, respeitoso, sem explorar a causa",
      ocasiao: "aviso",
      precisaFotoReal: false,
    },
    headline: "Feriado de 20/11",
    blocos: [
      { papel: "chamada", texto: "Comunicado" },
      { papel: "data", texto: "Sexta-feira, 20/11" },
      { papel: "corpo", texto: "Em razão do Dia da Consciência Negra, todas as nossas unidades estarão fechadas nesta sexta-feira." },
      { papel: "nota", texto: "No sábado, 21/11, voltamos a atender normalmente." },
    ],
    molde: "brand/referencias-posts/aviso/01.jpg",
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
      tema: "Aviso de feriado municipal na terça-feira, 08/12: unidades de Ananindeua/PA, Teresina/PI e São Luís/MA fechadas; a expedição da Raposa/MA e as demais unidades funcionam normalmente",
      angulo: "Aviso direto ao cliente",
      data: "2026-12-08",
      ocasiao: "aviso",
      precisaFotoReal: false,
    },
    headline: "Feriado municipal",
    blocos: [
      { papel: "chamada", texto: "Comunicado" },
      { papel: "data", texto: "Terça-feira, 08/12" },
      { papel: "corpo", texto: "Em razão do feriado municipal, no dia 08/12, nossas unidades de:" },
      { papel: "lista", texto: "Estarão fechadas: Ananindeua/PA, Teresina/PI e São Luís/MA" },
      { papel: "destaque", texto: "Exceção: a expedição da Raposa/MA funcionará normalmente." },
      { papel: "nota", texto: "As demais unidades funcionarão normalmente." },
    ],
    // O molde 01 é a arte de feriado que o próprio ChatGPT fez: com ele, o par compararia a cópia com o original.
    molde: "brand/referencias-posts/aviso/02.jpg",
  },
];

/** "01" a "10": o número de um pedido nos nomes dos arquivos. */
export const numeroDoPedido = (indice: number) => String(indice + 1).padStart(2, "0");

const PAPEL_NO_CHATGPT: Record<Bloco["papel"], string> = { chamada: "Chamada", data: "Data", corpo: "Corpo", lista: "Lista", destaque: "Destaque", nota: "Nota" };

const CORES_NO_CHATGPT = {
  marca: "Use as cores da marca: teal #2F646A e #63B5AF, branco, off-white #F0EFEA e cinzas.",
  ocasiao: "Use as cores da marca ou as da própria data.",
} as const;

/** O pedido ao ChatGPT como alguém da equipe escreveria: os mesmos fatos e o mesmo texto que o app recebe, sem ajuda nem desvantagem. */
export function promptDoChatgpt(pedido: PedidoDeExemplo, temAncora: boolean): string {
  const { tema, angulo, publico, ocasiao } = pedido.brief;
  const textos = [
    `- Título: "${pedido.headline}"`,
    pedido.apoio && `- Linha de apoio: "${pedido.apoio}"`,
    ...(pedido.blocos ?? []).map((b) => `- ${PAPEL_NO_CHATGPT[b.papel]}: "${b.texto}"`),
  ];
  const partes = [
    "Crie um post para o feed do Instagram da EM Vidros, distribuidora de vidro plano e alumínio. Formato 4:5, na vertical (1080x1350).",
    [`Tema: ${tema}`, angulo && `Ângulo: ${angulo}`, publico && `Público: ${publico}`].filter(Boolean).join("\n"),
    `Escreva na arte exatamente estes textos, com esta grafia, e nenhum outro:\n${textos.filter(Boolean).join("\n")}`,
    `${CORES_NO_CHATGPT[ocasiao === "data-comemorativa" ? "ocasiao" : "marca"]} Não coloque logo, porque a logo entra depois.`,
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
 * e a segunda leitura. A chamada de texto é uma margem, não medida: 20 mil tokens de entrada, 4 mil de saída e uma
 * pesquisa na web.
 */
export function estimativaDoPedido(qualidade: Qualidade) {
  const imagem = custoEstimadoDaArte(qualidade);
  const texto = custoDe({ modelo: MODELO_DE_TEXTO, entrada: 20_000, saida: 4_000, buscas: 1 });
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
