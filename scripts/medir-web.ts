import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { montarSite } from "./site";

// Mede o que cada tela baixa: o pedaço de entrada, o que ele puxa junto, e o pedaço de cada tela.
// Uso: bun scripts/medir-web.ts [--json] [--top N] [--quem <trecho do caminho>] [--tela <Conversa>]
// --quem mostra a cadeia de imports estáticos que traz o arquivo para o pedaço de entrada; --tela, de onde vêm os bytes da tela.
const args = process.argv.slice(2);
const opcao = (nome: string) => (args.includes(nome) ? args[args.indexOf(nome) + 1] : undefined);
const top = Number(opcao("--top")) || 25;

type Import = { path: string; kind: string };
type Saida = { entryPoint?: string; imports: Import[]; inputs: Record<string, { bytesInOutput: number }> };
type Meta = { inputs: Record<string, { imports: Import[] }>; outputs: Record<string, Saida> };

const dir = await mkdtemp(join(tmpdir(), "medir-web-"));
const r = await montarSite(dir, { metafile: true });
if (!r.success || !r.metafile) {
  for (const log of r.logs) console.error(log);
  process.exit(1);
}
const meta: Meta = typeof r.metafile === "string" ? JSON.parse(r.metafile) : r.metafile;
const nome = (caminho: string) => caminho.split("/").pop()!;
const saidas = new Map(Object.entries(meta.outputs).map(([caminho, s]) => [nome(caminho), s]));
// Tamanho do arquivo escrito, não o `bytes` do metafile, que não bate com o que o navegador baixa.
const tamanhos = new Map<string, { bruto: number; gzip: number }>();
for (const arquivo of saidas.keys()) {
  if (!arquivo.endsWith(".js")) continue;
  const conteudo = await Bun.file(join(dir, arquivo)).bytes();
  tamanhos.set(arquivo, { bruto: conteudo.length, gzip: Bun.gzipSync(conteudo).length });
}

/** O pedaço e tudo que ele importa de forma estática: o que o navegador baixa antes de rodar. */
function fecho(raiz: string, fora = new Set<string>()) {
  const visto = new Set<string>();
  const pilha = [raiz];
  while (pilha.length) {
    const atual = pilha.pop()!;
    if (visto.has(atual) || fora.has(atual)) continue;
    visto.add(atual);
    for (const i of saidas.get(atual)?.imports ?? []) if (i.kind === "import-statement" && i.path.endsWith(".js")) pilha.push(nome(i.path));
  }
  return visto;
}
const soma = (pedacos: Iterable<string>) => {
  let bruto = 0;
  let comprimido = 0;
  for (const p of pedacos) {
    bruto += tamanhos.get(p)?.bruto ?? 0;
    comprimido += tamanhos.get(p)?.gzip ?? 0;
  }
  return { bruto, gzip: comprimido };
};

const html = await Bun.file(join(dir, "index.html")).text();
const entrada = nome(/<script[^>]+src="([^"]+\.js)"/.exec(html)![1]!);
const inicial = fecho(entrada);
const js = [...tamanhos.keys()];

/** De onde vêm os bytes: o pacote do node_modules, ou a pasta do código do app. */
const origem = (caminho: string) => {
  const pacote = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(caminho);
  if (pacote) return pacote[1]!;
  const app = /src\/web\/((?:[^/]+\/)?)/.exec(caminho);
  return app ? `src/web/${app[1] && !app[1].includes(".") ? app[1] : ""}` : caminho.replace(/^.*?src\//, "src/");
};
const porOrigem = (pedacos: Iterable<string>) => {
  const bytes = new Map<string, number>();
  for (const p of pedacos) {
    for (const [caminho, i] of Object.entries(saidas.get(p)!.inputs)) bytes.set(origem(caminho), (bytes.get(origem(caminho)) ?? 0) + i.bytesInOutput);
  }
  return [...bytes].sort((a, b) => b[1] - a[1]).slice(0, top);
};

const pedacosJs = [...saidas].filter(([p]) => p.endsWith(".js"));
const shell = pedacosJs.find(([, s]) => s.entryPoint?.endsWith("src/web/Shell.tsx"))?.[0];
const importadores = (pedaco: string) =>
  pedacosJs.filter(([, s]) => s.imports.some((i) => i.kind === "dynamic-import" && nome(i.path) === pedaco)).map(([p]) => p);

/**
 * `frio`: tudo que o navegador baixa para mostrar a tela sem nada em cache (entrada, Shell fora da tela de entrar, quem
 * importa a tela e a própria tela). `propria`: só o que é da tela, o que a troca de tela custa depois do primeiro carregamento.
 */
const telas = pedacosJs
  .filter(([p, s]) => s.entryPoint && p !== entrada)
  .map(([p, s]) => {
    const tela = s.entryPoint!.replace(/^.*(node_modules\/|src\/web\/(telas\/)?)/, "");
    const comShell = shell && p !== shell && tela !== "Entrar.tsx";
    const antes = new Set([...inicial, ...(comShell ? fecho(shell) : []), ...importadores(p).flatMap((q) => [...fecho(q)])]);
    const propria = fecho(p, antes);
    return { tela, frio: soma([...antes, ...propria]), propria: soma(propria), origem: porOrigem(propria) };
  });

const relatorio = {
  entrada: { arquivo: entrada, ...soma([entrada]) },
  inicial: { pedacos: inicial.size, ...soma(inicial) },
  totalJs: { pedacos: js.length, ...soma(js) },
  telas,
  origemDoInicial: porOrigem(inicial),
};
await rm(dir, { recursive: true, force: true });

/** Busca em largura a partir de main.tsx pelos imports estáticos, até o primeiro arquivo que casa com o trecho. */
function quemTraz(trecho: string) {
  const raiz = Object.keys(meta.inputs).find((p) => p.endsWith("src/web/main.tsx"))!;
  const pai = new Map<string, string | null>([[raiz, null]]);
  const fila = [raiz];
  while (fila.length) {
    const atual = fila.shift()!;
    if (atual.includes(trecho)) {
      const cadeia = [];
      for (let p: string | null | undefined = atual; p; p = pai.get(p)) cadeia.unshift(p.replace(/^.*?(node_modules|src)\//, "$1/"));
      return cadeia;
    }
    for (const i of meta.inputs[atual]?.imports ?? []) {
      if (i.kind !== "import-statement" || pai.has(i.path)) continue;
      pai.set(i.path, atual);
      fila.push(i.path);
    }
  }
  return null;
}

const quem = opcao("--quem");
const tela = opcao("--tela");
if (quem) {
  console.log(quemTraz(quem)?.join("\n  -> ") ?? `nenhum import estático leva a "${quem}" a partir de main.tsx`);
} else if (tela) {
  for (const [o, b] of telas.find((t) => t.tela.startsWith(tela))?.origem ?? []) console.log(`${(b / 1024).toFixed(1).padStart(8)} KB  ${o}`);
} else if (args.includes("--json")) {
  console.log(JSON.stringify(relatorio, null, 2));
} else {
  const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
  console.log(`entrada (${entrada}): ${kb(relatorio.entrada.bruto)}, ${kb(relatorio.entrada.gzip)} gzip`);
  console.log(`baixado antes da primeira tela: ${inicial.size} pedaços, ${kb(relatorio.inicial.bruto)}, ${kb(relatorio.inicial.gzip)} gzip`);
  console.log(`todo o JS: ${js.length} pedaços, ${kb(relatorio.totalJs.bruto)}, ${kb(relatorio.totalJs.gzip)} gzip`);
  console.log("\npor tela, gzip: frio = tudo para abrir a tela sem cache; própria = só o pedaço da tela");
  for (const t of telas.sort((a, b) => b.frio.gzip - a.frio.gzip))
    console.log(`  ${t.tela.padEnd(20)} frio ${kb(t.frio.gzip).padStart(9)}   própria ${kb(t.propria.gzip).padStart(9)}`);
  console.log(`\nde onde vem o que baixa antes da primeira tela (minificado, antes do gzip):`);
  for (const [o, b] of relatorio.origemDoInicial) console.log(`  ${kb(b).padStart(10)}  ${o}`);
}
