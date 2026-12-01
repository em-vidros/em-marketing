import { afterAll, expect, test } from "bun:test";
import fc from "fast-check";
import { q } from "../v2/banco";
import { configDoBot, gravarVersao, type Editavel } from "./config";

/**
 * A tela de configuração manda só os campos que a pessoa mudou, e gravarVersao junta com a config em vigor.
 * O invariante: um campo que uma gravação aceitou continua valendo depois de outra gravação, ao mesmo tempo,
 * que mudou só outros campos. Dois admins salvando o mesmo bot não desfazem a mudança um do outro.
 */

afterAll(() => q`DELETE FROM versoes_bot WHERE bot_id = 'reels'`);

const CAMPOS = ["nome", "descricao", "setor", "prompt", "regras"] as const satisfies readonly (keyof Editavel)[];

test("gravações ao mesmo tempo de campos diferentes do mesmo bot ficam todas", async () => {
  await fc.assert(
    fc.asyncProperty(fc.shuffledSubarray([...CAMPOS], { minLength: 2 }), fc.nat(), async (campos, rodada) => {
      const mudancas = campos.map((campo) => ({ [campo]: `${campo} ${rodada}-${crypto.randomUUID().slice(0, 8)}` }) as Partial<Editavel>);

      await Promise.all(mudancas.map((m, i) => gravarVersao("reels", m, `admin${i}@emvidros.com.br`)));

      const config = await configDoBot("reels");
      for (const m of mudancas) expect(config).toMatchObject(m);
    }),
    { numRuns: 30, seed: 282 },
  );
});
