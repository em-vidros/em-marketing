/** O dia da semana de uma data, na grafia do brandbook. O índice é o de `Date.getUTCDay()`. */
export const DIAS_DA_SEMANA = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"] as const;

/** Uma data dd/mm ou dd/mm/aaaa achada num texto, com o ano já resolvido. */
export interface DataCitada {
  texto: string;
  inicio: number;
  fim: number;
  dia: number;
  mes: number;
  ano: number;
}

/** Um dia da semana escrito ao lado de uma data que não cai nele. */
export interface DiaErrado {
  data: string;
  escrito: string;
  certo: string;
}

const RE_DATA = /(?<!\d)(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?![\d/])/g;

const RE_DIA_DA_SEMANA = /(?<!\p{L})(domingo|segunda|terça|terca|quarta|quinta|sexta|sábado|sabado)(?:-feira)?(?!\p{L})/giu;

/** O que pode separar o dia da semana da data que ele nomeia: "Terça-feira, 08/12", "neste sábado, dia 12/12", "08/12 (terça)". */
const RE_ANTES = /^[\s,]*(?:dia\s+)?$/i;
const RE_DEPOIS = /^[\s,(–-]*$/;

/** As datas dd/mm e dd/mm/aaaa de um texto. A sem ano fica no `anoPadrao`; a que não existe no calendário fica de fora. */
export function datasCitadas(texto: string, anoPadrao: number): DataCitada[] {
  return [...texto.matchAll(RE_DATA)].flatMap((m) => {
    const dia = Number(m[1]);
    const mes = Number(m[2]);
    const ano = m[3] ? Number(m[3]) : anoPadrao;
    const data = new Date(Date.UTC(ano, mes - 1, dia));
    const existe = data.getUTCMonth() === mes - 1 && data.getUTCDate() === dia;

    return existe ? [{ texto: m[0], inicio: m.index, fim: m.index + m[0].length, dia, mes, ano }] : [];
  });
}

export const diaDaSemana = (d: Pick<DataCitada, "dia" | "mes" | "ano">) => DIAS_DA_SEMANA[new Date(Date.UTC(d.ano, d.mes - 1, d.dia)).getUTCDay()]!;

/** "Dias da semana: 08/12/2026 é terça-feira." para o modelo de texto, que não calcula o dia da semana. Null sem data. */
export function linhaDosDiasDaSemana(texto: string, anoPadrao: number): string | null {
  const unicas = new Map(datasCitadas(texto, anoPadrao).map((d) => [comAno(d), d]));
  if (unicas.size === 0) return null;
  const frases = [...unicas].map(([data, d]) => `${data} é ${diaDaSemana(d)}`);

  return `Dias da semana: ${frases.join("; ")}.`;
}

/** Os dias da semana escritos colados a uma data em que não caem, como "Quarta-feira, 08/12" em 2026. */
export function diasDaSemanaErrados(texto: string, anoPadrao: number): DiaErrado[] {
  const escritos = [...texto.matchAll(RE_DIA_DA_SEMANA)].map((m) => ({ palavra: m[0], nome: semAcento(m[1]!), inicio: m.index, fim: m.index + m[0].length }));

  return datasCitadas(texto, anoPadrao).flatMap((d) => {
    const vizinho = escritos.find((e) => (e.fim <= d.inicio && RE_ANTES.test(texto.slice(e.fim, d.inicio))) || (e.inicio >= d.fim && RE_DEPOIS.test(texto.slice(d.fim, e.inicio))));
    const certo = diaDaSemana(d);
    if (!vizinho || semAcento(certo).startsWith(vizinho.nome)) return [];

    return [{ data: d.texto, escrito: vizinho.palavra, certo }];
  });
}

const doisDigitos = (n: number) => String(n).padStart(2, "0");

const comAno = (d: DataCitada) => `${doisDigitos(d.dia)}/${doisDigitos(d.mes)}/${d.ano}`;

const semAcento = (texto: string) => texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
