import tailwind from "bun-plugin-tailwind";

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
    plugins: [tailwind],
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    ...extra,
  });
