import { afterEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import sharp from "sharp";
import { CONCEITOS_FALSOS, openaiFalsa } from "../../test/openaiFalsa";
import { estudioDeTeste } from "../../test/estudio";
import type { ArtVariant, Brief } from "../domain/art/pipeline";
import { gerarParecidas } from "./parecidas";
import { abrirConversa, criarPost, gravarPost, postDaConversa, transicionar, type EtapaPost, type Evento } from "./post";

const { arquivos } = estudioDeTeste();
const brief: Brief = { pilar: "AUTORIDADE", tema: "vidro temperado x comum", angulo: "quebra segura", precisaFotoReal: false };
const headline = { headline: "O temperado quebra em grãos", apoio: "", blocos: [] };
const conceitoDa = (n: number) => ({ resumo: `Escolhido ${n}`, cena: `chosen scene ${n}`, tipografia: `chosen type ${n}`, rotulos: n === 2 ? ["quebra segura"] : [], logo: "inferior-direito" as const, paleta: "marca" as const, lugares: [] });

let rede: Awaited<ReturnType<typeof openaiFalsa>> | null = null;
const geradas: string[] = [];
afterEach(() => {
  rede?.restaurar();
  rede = null;
  for (const p of geradas.splice(0)) rmSync(p, { force: true });
});

/** Um post desta conversa com 3 variações, cada uma com o seu conceito e a sua imagem colada no armazenamento. */
async function postComVariacoes(depoisDaEscolha: boolean, conceito: (n: number) => ArtVariant["conceito"] = conceitoDa) {
  const conversaId = `parecidas-${crypto.randomUUID()}`;
  await abrirConversa(conversaId, "chefe");
  const cores = ["#2F646A", "#63B5AF", "#F0EFEA"];
  const artes = await Promise.all(
    cores.map(async (cor, i): Promise<ArtVariant> => {
      const arquivo = await arquivos.salvar(await sharp({ create: { width: 40, height: 50, channels: 3, background: cor } }).png().toBuffer(), "png");
      return { variant: i + 1, ancora: { origem: "pedido", arquivo }, conceito: conceito(i + 1), path: `/tmp/parecidas-v${i + 1}.jpg`, problemas: [] };
    }),
  );
  const eventos: Evento[] = [{ tipo: "headline", headline }, { tipo: "artes", artes }, ...(depoisDaEscolha ? [{ tipo: "escolha" as const, variante: 1 }] : [])];
  const post = eventos.reduce<EtapaPost>((p, e) => {
    const r = transicionar(p, e);
    if (!r.ok) throw new Error(r.motivo);
    return r.post;
  }, await criarPost(conversaId, brief, "feed"));
  await gravarPost(post);

  return { conversaId, artes };
}

describe("mais como esta", () => {
  for (const momento of ["antes", "depois"] as const)
    test(`${momento} da escolha: o diretor de arte recebe o conceito da variação 2 e a imagem dela, e as 3 novas saem sobre essa mesma imagem`, async () => {
      rede = await openaiFalsa();
      const { conversaId, artes } = await postComVariacoes(momento === "depois");

      const saida = await gerarParecidas(await postDaConversa(conversaId), 2, arquivos);
      const depois = await postDaConversa(conversaId);
      if (depois?.etapa === "artes") geradas.push(...depois.artes.map((a) => a.path));

      const [direcao] = rede.chamadas.filter((c) => c.tipo === "conceitos");
      const conteudo = JSON.stringify(direcao?.corpo.input);
      const imagemDoDiretor = /data:image\/jpeg;base64,([A-Za-z0-9+/=]+)/.exec(conteudo)?.[1] ?? "nenhuma imagem";
      const ancorasDasArtes = rede.chamadas.filter((c) => c.tipo === "imagem").map((c) => Buffer.from(c.corpo.imagens?.[0] ?? []).toString("base64"));

      expect(saida).toMatchObject({ ok: true, escolhida: null, artes: CONCEITOS_FALSOS.map((c) => ({ conceito: c.resumo })) });
      expect(conteudo).toContain(JSON.stringify(JSON.stringify(conceitoDa(2))).slice(1, -1));
      expect(conteudo.match(/input_image/g)).toHaveLength(1);
      expect(ancorasDasArtes).toEqual([imagemDoDiretor, imagemDoDiretor, imagemDoDiretor]);
      expect(depois).toMatchObject({ etapa: "artes", artes: [1, 2, 3].map(() => ({ ancora: artes[1]!.ancora })) });
    }, 20_000);

  test("a variação de antes dos conceitos recusa em vez de gerar 3 ideias novas", async () => {
    rede = await openaiFalsa();
    const { conversaId } = await postComVariacoes(false, () => undefined);

    const saida = await gerarParecidas(await postDaConversa(conversaId), 2, arquivos);

    expect(saida).toMatchObject({ ok: false, motivo: expect.stringContaining("antes dos conceitos") });
    expect(rede.contar("imagem")).toBe(0);
  });
});
