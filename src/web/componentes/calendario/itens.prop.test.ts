import { expect, test } from "bun:test";
import fc from "fast-check";
import { ordem, type ItemPauta } from "./itens";

const pauta = (id: number, titulo: string, hora: string | null): ItemPauta => ({
  tipo: "pauta",
  id,
  dia: "2026-10-15",
  hora,
  titulo,
  pilar: null,
  nota: "",
  conversaId: null,
});

/** "Post sem headline (2)" vem antes de "Post sem headline (10)": o número no título conta pelo valor. */
test("itens no mesmo horário com o mesmo título e números diferentes saem na ordem dos números", () => {
  fc.assert(
    fc.property(
      fc.uniqueArray(fc.nat(100_000), { minLength: 2, maxLength: 8 }),
      fc.constantFrom(["Post sem headline (", ")"], ["Pauta ", ""], ["Box ", " vidros"]),
      fc.constantFrom(null, "09:00"),
      (numeros, [antes, depois], hora) => {
        const itens = numeros.map((n) => pauta(n, `${antes}${n}${depois}`, hora));

        expect([...itens].sort(ordem).map((i) => i.id)).toEqual([...numeros].sort((a, b) => a - b));
      },
    ),
  );
});
