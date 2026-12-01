import { cp, mkdir, rm } from "node:fs/promises";
import { montarSite } from "./site";

// Monta o site estático que a Vercel serve; a API roda em api/index.ts.
await rm("dist", { recursive: true, force: true });
const r = await montarSite("dist");
if (!r.success) {
  for (const log of r.logs) console.error(log);
  process.exit(1);
}
await cp("brand/assets/web", "dist", { recursive: true });
await mkdir("dist/logo", { recursive: true });
await cp("brand/assets/logo", "dist/logo", { recursive: true, filter: (f) => f.endsWith(".svg") || !f.split("/").pop()!.includes(".") });
await cp("brand/assets/fonts", "dist/fontes", { recursive: true, filter: (f) => f.endsWith(".ttf") || !f.split("/").pop()!.includes(".") });
await cp("src/web/privacidade.html", "dist/privacidade.html");
console.log(`site montado em dist/ (${r.outputs.length} arquivos)`);
