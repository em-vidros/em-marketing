import { expect, test, describe } from "bun:test";
import type { Bloco } from "../art/pipeline";
import { validarLegenda, validarTextoDaArte, temErro } from "./validate";

const arte = (headline: string, apoio?: string) => ({ headline, apoio, blocos: [] });

const regras = (ps: { regra: string }[]) => ps.map((p) => p.regra);

describe("legenda aprovada", () => {
  // Exemplar do §10.4, pilar AUTORIDADE, com o bloco de hashtags do §11.5.
  const boa = `O temperado quebra em grãos. O comum, em lâminas.

Por isso a norma exige temperado em box, porta e guarda-corpo.
Nossa linha é certificada pelo INMETRO e pelo Instituto Falcão Bauer nas espessuras 6, 8 e 10 mm.

Confira a espessura certa para o seu projeto.

#EMVidros #VidroTemperado #SetorVidreiro #Maranhão`;

  test("não gera erro", () => {
    const ps = validarLegenda(boa, { pilar: "AUTORIDADE" });
    expect(ps.filter((p) => p.severidade === "erro")).toEqual([]);
  });

  test("INMETRO em caixa alta não é violação", () => {
    expect(regras(validarLegenda(boa))).not.toContain("§5.5 caixa alta");
  });
});

describe("legenda no tom antigo do voice.md", () => {
  // Escrita segundo o brand/voice.md que este commit remove: 🩵 de assinatura,
  // pergunta provocativa, 7 hashtags, urgência de varejo.
  const ruim = `Você sabia que o vidro temperado é 5x mais resistente? 🩵✨

Somos referência no mercado e trabalhamos com produtos de alta qualidade!
Venha conferir nossa linha completa de 10mm!

Fale com a unidade mais próxima e peça o orçamento pelo 0800 150 0103.

#vidros #EMVidros #qualidade #vidrosdequalidade #instagood #temperado #Imperatriz`;

  const ps = validarLegenda(ruim, { pilar: "AUTORIDADE" });

  test("pega a pergunta genérica", () => {
    expect(ps.some((p) => p.detalhe.includes("Você sabia"))).toBe(true);
  });
  test("pega 🩵 e ✨ da lista negra", () => {
    const negra = ps.filter((p) => p.regra === "§11.4 lista negra");
    expect(negra.length).toBe(2);
  });
  test("pega dois emojis seguidos e o emoji no gancho", () => {
    expect(ps.filter((p) => p.regra === "§11.2 emoji").length).toBeGreaterThanOrEqual(2);
  });
  test("pega o teto de 5 hashtags e a ordem de #EMVidros", () => {
    const tags = ps.filter((p) => p.regra === "§11.5 hashtag");
    expect(tags.some((p) => p.detalhe.includes("7 hashtags"))).toBe(true);
    expect(tags.some((p) => p.detalhe.includes("primeira"))).toBe(true);
    expect(tags.some((p) => p.detalhe.includes("#qualidade"))).toBe(true);
  });
  test("pega urgência de varejo e superlativo", () => {
    const lex = ps.filter((p) => p.regra === "§9.3 léxico proibido");
    expect(lex.some((p) => p.detalhe.includes("enha conferir"))).toBe(true);
    expect(lex.some((p) => p.detalhe.toLowerCase().includes("referência"))).toBe(true);
  });
  test("pega 10mm sem espaço", () => {
    expect(regras(ps)).toContain("§5.6 unidades");
  });
  test("pega mais de uma exclamação", () => {
    expect(ps.some((p) => p.detalhe.includes("exclamações"))).toBe(true);
  });
  test("pega dois CTAs", () => {
    expect(ps.some((p) => p.regra === "§10.3 CTA")).toBe(true);
  });
});

describe("regras pontuais", () => {
  const base = "Gancho curto e direto.\n\nCorpo.\n\n#EMVidros #VidroTemperado";

  test("MARCA não aceita CTA", () => {
    const ps = validarLegenda(`Onze anos de EM Vidros.\n\nDe uma fábrica na Raposa a seis unidades.\n\nFale com a unidade mais próxima.\n\n#EMVidros`, { pilar: "MARCA" });
    expect(ps.some((p) => p.regra === "§10.3 CTA" && p.severidade === "erro")).toBe(true);
  });

  test("MARCA sem CTA passa", () => {
    const ps = validarLegenda(`Onze anos de EM Vidros.\n\nDe uma fábrica na Raposa a seis unidades no Maranhão, Pará e Piauí.\n\n#EMVidros #Maranhão`, { pilar: "MARCA" });
    expect(temErro(ps)).toBe(false);
  });

  test("hashtag no meio do texto é erro", () => {
    const ps = validarLegenda(`Gancho curto.\n\nCorpo com #EMVidros no meio.\n\n#EMVidros #Maranhão`);
    expect(ps.some((p) => p.detalhe.includes("dentro do texto"))).toBe(true);
  });

  test("grafia errada do nome", () => {
    expect(validarLegenda(base.replace("Gancho", "EM VIDROS")).some((p) => p.regra === "§2.1 grafia do nome")).toBe(true);
  });

  test("tagline em minúsculas é erro", () => {
    expect(validarTextoDaArte(arte("imagine em vidro")).some((p) => p.regra === "§2.2 grafia da tagline")).toBe(true);
  });

  test("caixa alta para ênfase", () => {
    const ps = validarLegenda(`PROMOÇÃO IMPERDÍVEL SÓ HOJE AGORA.\n\nCorpo.\n\n#EMVidros`);
    expect(regras(ps)).toContain("§5.5 caixa alta");
  });

  test("emoji da lista branca passa", () => {
    const ps = validarLegenda(`Box pronto para levar hoje.\n\nEm seis unidades. 📍 Imperatriz.\n\n#EMVidros #Imperatriz`);
    expect(ps.filter((p) => p.regra.startsWith("§11"))).toEqual([]);
  });

  test("falta de #EMVidros é erro", () => {
    expect(validarLegenda("Gancho.\n\nCorpo.\n\n#VidroTemperado").some((p) => p.detalhe.includes("falta #EMVidros"))).toBe(true);
  });
});

describe("texto da arte", () => {
  test("emoji na arte é erro", () => {
    expect(validarTextoDaArte(arte("Dia do Vidraceiro 🎉")).some((p) => p.regra === "§11.2 emoji")).toBe(true);
  });
  test("headline limpo passa", () => {
    expect(temErro(validarTextoDaArte(arte("18 de maio. Dia do Vidraceiro.", "Quem transforma projeto em obra.")))).toBe(false);
  });
  test("espessura sem espaço é erro", () => {
    expect(validarTextoDaArte(arte("Temperado 8mm certificado")).some((p) => p.regra === "§5.6 unidades")).toBe(true);
  });

  const AVISO: Bloco[] = [
    { papel: "chamada", texto: "Comunicado" },
    { papel: "data", texto: "Terça-feira, 08/12" },
    { papel: "corpo", texto: "Em razão do feriado municipal, nossas unidades de Ananindeua/PA e Teresina/PI estarão fechadas." },
    { papel: "nota", texto: "As demais unidades funcionarão normalmente." },
  ];
  const fonte = { texto: "Feriado municipal na terça-feira, 08/12: Ananindeua e Teresina fechadas", ano: 2026 };
  const erros = (blocos: Bloco[]) => validarTextoDaArte({ headline: "Feriado municipal", blocos }, { fonte }).filter((p) => p.severidade === "erro");

  test("o aviso com os fatos do pedido passa", () => {
    expect(erros(AVISO)).toEqual([]);
  });

  test("um número que não está no pedido é erro, e 08 e 8 contam como o mesmo", () => {
    expect(erros([...AVISO, { papel: "destaque", texto: "Voltamos no dia 9" }]).map((p) => p.detalhe)).toEqual([expect.stringContaining("número 9")]);
    expect(erros([...AVISO, { papel: "destaque", texto: "Fechado no dia 8" }])).toEqual([]);
  });

  test("um dia da semana ao lado de uma data em que ele não cai é erro", () => {
    const trocado = AVISO.map((b) => (b.papel === "data" ? { ...b, texto: "Quarta-feira, 08/12" } : b));
    expect(erros(trocado).map((p) => p.detalhe)).toEqual(['"Quarta-feira" ao lado de 08/12, mas 08/12 cai em terça-feira.']);
    expect(erros([{ papel: "corpo", texto: "Neste sábado, dia 12/12, fechamos às 11h." }]).length).toBeGreaterThan(0);
  });

  test("a arte com mais de 40 palavras somando todos os textos é erro", () => {
    const corpo = (palavras: number): Bloco[] => [{ papel: "corpo", texto: Array.from({ length: palavras }, () => "vidro").join(" ") }];
    expect(erros(corpo(38))).toEqual([]);
    expect(erros(corpo(39)).map((p) => p.detalhe)).toEqual(["a arte tem 41 palavras somando todos os textos; o teto é 40."]);
  });
});

describe("§10.3 o CTA segue o público", () => {
  const comCta = (cta: string) => `Box em temperado 8 mm, pronta entrega.

Tamanhos padronizados.
Sem espera por beneficiamento.

${cta}

#EMVidros #VidroTemperado #Maranhão`;
  const regraDoPublico = (texto: string, publico: "vidraceiro" | "arquiteto" | "consumidor", pilar = "PROVA") =>
    validarLegenda(texto, { pilar, publico }).filter((p) => p.regra === "§10.3 CTA por público");

  test('"compre com a gente" é erro para o consumidor e passa para o vidraceiro', () => {
    const texto = comCta("Compre com a gente.");
    expect(regraDoPublico(texto, "consumidor").some((p) => p.detalhe.includes("Compre com a gente"))).toBe(true);
    expect(regraDoPublico(texto, "vidraceiro")).toEqual([]);
  });

  test("o arquiteto também não é levado direto à EM Vidros", () => {
    for (const cta of ["Fale com a EM Vidros.", "Fale com a unidade mais próxima.", "Peça o orçamento pelo 0800 150 0103."])
      expect(temErro(regraDoPublico(comCta(cta), "arquiteto"))).toBe(true);
  });

  test("a vidraçaria parceira aprova o consumidor e o arquiteto", () => {
    const texto = comCta("Procure uma vidraçaria parceira EM Vidros.");
    expect(regraDoPublico(texto, "consumidor")).toEqual([]);
    expect(regraDoPublico(texto, "arquiteto")).toEqual([]);
    expect(regraDoPublico(comCta("Peça o orçamento a uma vidraçaria parceira EM Vidros."), "consumidor")).toEqual([]);
  });

  test("consumidor sem a chamada da vidraçaria parceira é erro, e o vidraceiro mantém os CTAs da EM", () => {
    expect(regraDoPublico(comCta("Salve para consultar depois."), "consumidor").some((p) => p.detalhe.includes("falta a chamada"))).toBe(true);
    expect(regraDoPublico(comCta("Peça o orçamento pelo 0800 150 0103."), "vidraceiro")).toEqual([]);
  });

  test("MARCA e GENTE não exigem a vidraçaria parceira", () => {
    expect(regraDoPublico(comCta("Estamos contratando, link na bio."), "consumidor", "GENTE")).toEqual([]);
    expect(regraDoPublico(comCta("Aniversário de 30 anos da EM Vidros."), "consumidor", "MARCA")).toEqual([]);
  });

  test("sem público a validação segue como antes", () => {
    expect(validarLegenda(comCta("Compre com a gente."), { pilar: "PROVA" }).some((p) => p.regra === "§10.3 CTA por público")).toBe(false);
  });

  test("a chamada da vidraçaria parceira conta como CTA no pilar MARCA", () => {
    const ps = validarLegenda(comCta("Procure uma vidraçaria parceira EM Vidros."), { pilar: "MARCA", publico: "consumidor" });
    expect(ps.some((p) => p.regra === "§10.3 CTA" && p.severidade === "erro")).toBe(true);
  });

  test("o texto da arte acusa a chamada direta para o consumidor", () => {
    expect(temErro(validarTextoDaArte(arte("Box em 8 mm", "Compre com a gente"), { publico: "consumidor" }))).toBe(true);
    expect(temErro(validarTextoDaArte(arte("Box em 8 mm", "Compre com a gente"), { publico: "vidraceiro" }))).toBe(false);
    expect(temErro(validarTextoDaArte(arte("Box em 8 mm"), { publico: "consumidor" }))).toBe(false);
  });
});
