import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Estudio } from "../src/v2/artes";
import { arquivosNoDisco } from "../src/v2/arquivos";
import { banco } from "../src/v2/banco";

const semModelo = () => Promise.reject(new Error("Os testes das rotas não chamam a OpenAI."));

/**
 * O estúdio que as rotas pedem: o Postgres do preload e arquivos numa pasta temporária, apagada na saída.
 * A IA não lê nenhum bloco, então uma imagem aberta no editor fica chapada, sem camadas.
 */
export function estudioDeTeste(): Estudio {
  const dir = mkdtempSync(join(tmpdir(), "em-marketing-estudio-"));
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
  return {
    banco: banco(),
    arquivos: arquivosNoDisco(join(dir, "arquivos")),
    ia: { lerReferencia: semModelo, planejarArte: semModelo, gerarCena: semModelo, lerArte: async () => [], apagarAreas: semModelo },
  };
}
