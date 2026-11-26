import { afterEach, expect, test } from "bun:test";
import { usePreferencias } from "./preferencias";

const descriptorOriginal = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

afterEach(() => {
  if (descriptorOriginal) Object.defineProperty(globalThis, "localStorage", descriptorOriginal);
  else delete (globalThis as { localStorage?: Storage }).localStorage;
});

test("preferências funcionam sem quebrar quando localStorage falta ou lança erro", () => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new Error("bloqueado");
    },
  });

  const s = usePreferencias.getState();
  s.setBarraOculta(true);
  s.setVistaBiblioteca("lista");
  s.setVisaoCalendario("month");
  s.alternarArquivadas();
  s.alternarEquipe();

  expect(usePreferencias.getState()).toMatchObject({
    barraOculta: true,
    vistaBiblioteca: "lista",
    visaoCalendario: "month",
    arquivadasAberta: true,
    equipeAberta: false,
  });

  s.setBarraOculta(false);
  s.setVistaBiblioteca("grade");
  s.setVisaoCalendario("week");
  s.setArquivadasAberta(false);
  s.alternarEquipe();

  expect(usePreferencias.getState()).toMatchObject({
    barraOculta: false,
    vistaBiblioteca: "grade",
    visaoCalendario: "week",
    arquivadasAberta: false,
    equipeAberta: true,
  });
});
