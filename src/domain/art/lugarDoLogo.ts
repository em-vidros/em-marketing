import { tokens } from "../brand";

/** Altura sobre largura do logo oficial (viewBox 2272×1888). */
const PROPORCAO = 1888 / 2272;

/** GLOSSARY, Conceito: o lugar do logo, que o diretor de arte escolhe para cada variação. */
export const LUGARES_DO_LOGO = ["inferior-direito", "inferior-centro", "topo-centro"] as const;
export type LugarDoLogo = (typeof LUGARES_DO_LOGO)[number];

/** Largura da logo e margem, por formato. No story, a base de 340 px fica livre para a interface do Instagram (§6.2). */
const MEDIDAS = {
  feed: { largura: 190, margem: 64, base: 64 },
  stories: { largura: 210, margem: 80, base: 360 },
} as const;

/** O logo grande do topo, como no molde do aviso. No story ele desce abaixo da zona segura de cima (§6.2). */
const NO_TOPO = { largura: 280, topo: { feed: 64, stories: tokens.formats.stories.safeZones.topPx + 40 } } as const;

/** O retângulo onde o logo entra numa tela do formato. O prompt pede este mesmo retângulo vazio. */
export function caixaDoLogo(lugar: LugarDoLogo, formato: "feed" | "stories", tela: { largura: number; altura: number }) {
  const m = MEDIDAS[formato];
  const largura = lugar === "topo-centro" ? NO_TOPO.largura : m.largura;
  const altura = Math.round(largura * PROPORCAO);
  const centro = Math.round((tela.largura - largura) / 2);
  const base = tela.altura - m.base - altura;

  switch (lugar) {
    case "inferior-direito":
      return { left: tela.largura - m.margem - largura, top: base, width: largura, height: altura };
    case "inferior-centro":
      return { left: centro, top: base, width: largura, height: altura };
    case "topo-centro":
      return { left: centro, top: NO_TOPO.topo[formato], width: largura, height: altura };
  }
}
