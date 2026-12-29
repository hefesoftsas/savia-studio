// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { useNativeMessages } from "@/features/native-flows/use-native-messages";
import { InsetLoading } from "@/components/inset-loading";
import { coreFlowsMessages } from "./core-messages";
import {
  setFlowsLocale,
  translateFlowsMessage,
  useFlowsLocale,
} from "./locale";
import { flowsMessages, useFlowsMessages } from "./messages";
import { usageFlowsMessages } from "./usage-messages";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
let container: HTMLDivElement | undefined;

function Labels() {
  const t = useFlowsMessages();
  const native = useNativeMessages();
  const locale = useFlowsLocale();
  return (
    <div>
      <span>{locale}</span>
      <span>{t("Workflows")}</span>
      <span>{native("Cancelar")}</span>
    </div>
  );
}

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  setFlowsLocale("en");
});

describe("host locale", () => {
  it("keeps loading and navigation translations available before page modules load", async () => {
    container = document.createElement("div");
    root = createRoot(container);
    await act(async () => root?.render(<InsetLoading title="Dashboard" />));
    expect(container.textContent).toContain("Loading...");
    await act(async () => setFlowsLocale("es"));
    expect(container.textContent).toContain("Cargando…");
    await act(async () => setFlowsLocale("pt"));
    expect(container.textContent).toContain("Carregando…");
    for (const locale of ["en", "es", "pt"] as const) {
      for (const key of Object.keys(coreFlowsMessages)) {
        expect(translateFlowsMessage(coreFlowsMessages, locale, key)).toBe(
          translateFlowsMessage(flowsMessages, locale, key),
        );
      }
      expect(
        translateFlowsMessage(coreFlowsMessages, locale, "Unknown %{name}", {
          name: "User text",
        }),
      ).toBe("Unknown User text");
    }
  });

  it("keeps optional cost messages separate and translates the tour fallback", () => {
    expect(coreFlowsMessages["Execution budget"]).toBeUndefined();
    expect(translateFlowsMessage(coreFlowsMessages, "es", "Cancel tour")).toBe(
      "Cancelar recorrido",
    );
    expect(
      translateFlowsMessage(usageFlowsMessages, "pt", "Execution budget"),
    ).toBe("Limites de execução");
    for (const [key, values] of Object.entries(usageFlowsMessages)) {
      expect(flowsMessages[key]).toEqual(values);
    }
  });

  it("defaults to English and updates core and native messages when the host changes language", async () => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root?.render(<Labels />));
    expect(container.textContent).toBe("enWorkflowsCancel");
    await act(async () => setFlowsLocale("es"));
    expect(container.textContent).toBe("esFlujosCancelar");
    expect(document.documentElement.lang).toBe("es");
    await act(async () => setFlowsLocale("pt"));
    expect(container.textContent).toBe("ptFluxosCancelar");
  });

  it("ignores unsupported or missing host values and interpolates without changing user content", () => {
    setFlowsLocale("es");
    setFlowsLocale(undefined);
    setFlowsLocale("fr");
    expect(
      translateFlowsMessage(flowsMessages, "es", "Open %{name}", {
        name: "Mi flujo",
      }),
    ).toBe("Abrir Mi flujo");
    expect(document.documentElement.lang).toBe("es");
  });
});
