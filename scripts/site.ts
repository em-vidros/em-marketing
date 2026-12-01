import tailwind from "bun-plugin-tailwind";

/**
 * O Streamdown importa o rehype-raw (e com ele o parse5, uns 160 KB) mesmo quando a lista de plugins o deixa de fora,
 * como faz o Markdown.tsx. No site, o import vira uma função vazia que ninguém chama.
 */
const semRehypeRaw: Bun.BunPlugin = {
  name: "sem-rehype-raw",
  setup(build) {
    build.onResolve({ filter: /^rehype-raw$/ }, () => ({ path: "rehype-raw", namespace: "sem-rehype-raw" }));
    build.onLoad({ filter: /.*/, namespace: "sem-rehype-raw" }, () => ({ contents: "export default function rehypeRaw() {}", loader: "js" }));
  },
};

/** O build do site, igual para o deploy (build-web.ts) e para a medição do pacote (medir-web.ts). */
export const montarSite = (outdir: string, extra: Partial<Bun.BuildConfig> = {}) =>
  Bun.build({
    entrypoints: ["src/web/index.html"],
    outdir,
    // Caminho absoluto: em /c/:id um "./chunk.js" vira /c/chunk.js, que o rewrite da SPA responde com HTML.
    publicPath: "/",
    // Cada tela vira um pedaço à parte (src/web/pedacos.ts), baixado só quando a pessoa abre a tela.
    splitting: true,
    minify: true,
    sourcemap: "linked",
    plugins: [tailwind, semRehypeRaw],
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    ...extra,
  });
