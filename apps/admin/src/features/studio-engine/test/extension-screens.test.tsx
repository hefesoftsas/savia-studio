// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { cleanup } from "@testing-library/react";
import { render } from "./locale-test-render";
import CompiledExtensionScreen, {
  extensionApiFor,
} from "../compiled-extension-screen";
import type { PluginApi } from "@savia/studio-shared/plugin-api";
import {
  extensionScreenFor,
  isExtensionScreenEnabled,
  isStorePluginScreen,
  storeScreenContributions,
  storeScreenDefaultHidden,
  storeScreenFor,
} from "../extension-screens";

describe("trusted extension screen registry", () => {
  const screen = {
    id: "inventory.sync.dashboard",
    extensionId: "inventory.sync",
    object: "inventory",
    view: "records",
    Screen: () => null,
  };

  it("keeps locale live and re-scopes the API when the owning extension changes", async () => {
    const calls: string[] = [];
    const request = async (path: string) => {
      calls.push(path);
      return { data: { total: 1 } };
    };
    const observed: PluginApi[] = [];
    function Screen({ savia }: { savia: PluginApi }) {
      observed.push(savia);
      return <div>{savia.i18n.locale}</div>;
    }
    const item = { ...screen, Screen };
    const instance = render(
      <CompiledExtensionScreen screen={item} request={request} locale="es" />,
    );
    try {
      const first = observed.at(-1)!;
      expect(first.i18n.locale).toBe("es");
      instance.rerender(
        <CompiledExtensionScreen screen={item} request={request} locale="pt" />,
      );
      expect(observed.at(-1)).toBe(first);
      expect(first.i18n.locale).toBe("pt");
      await first.services.get("summary");
      instance.rerender(
        <CompiledExtensionScreen
          screen={{ ...item, extensionId: "stock.sync" }}
          request={request}
          locale="en"
        />,
      );
      const second = observed.at(-1)!;
      expect(second).not.toBe(first);
      expect(second.i18n.locale).toBe("en");
      await second.services.get("summary");
      expect(calls).toEqual([
        "/extensions/inventory.sync/summary",
        "/extensions/stock.sync/summary",
      ]);
    } finally {
      cleanup();
    }
  });

  it("has no compiled screens after the store migration", () => {
    expect(extensionScreenFor("contracts", "records")).toBeUndefined();
    expect(extensionScreenFor("cotizador", "records")).toBeUndefined();
    expect(extensionScreenFor("inventory", "admin")).toBeUndefined();
  });

  it("requires the owning extension to be enabled for the tenant", () => {
    expect(
      isExtensionScreenEnabled(screen, [
        {
          manifest: { id: "inventory.sync" },
          builtIn: false,
          installed: { enabled: false },
        },
      ]),
    ).toBe(false);
    expect(
      isExtensionScreenEnabled(screen, [
        {
          manifest: { id: "inventory.sync" },
          builtIn: false,
          installed: { enabled: true },
        },
      ]),
    ).toBe(true);
  });

  it("provides each screen an API scoped to its owning extension", async () => {
    const request = async (path: string) => {
      expect(path).toBe("/extensions/inventory.sync/summary");
      return { data: { total: 1 } };
    };

    await expect(
      extensionApiFor(screen, request).services.get("summary"),
    ).resolves.toEqual({ total: 1 });
  });
});

describe("store screen slots", () => {
  const entries = [
    {
      manifest: { id: "service.collections" },
      builtIn: false,
      store: true,
      screens: [{ object: "cobros", view: "records", hidden: false }],
      installed: { enabled: true },
    },
    {
      manifest: { id: "custom.off" },
      builtIn: false,
      store: true,
      screens: [{ object: "otros", view: "records", hidden: true }],
      installed: { enabled: false },
    },
    {
      manifest: { id: "service.quotes" },
      builtIn: true,
      installed: null,
    },
  ];

  it("resolves screens of enabled store plugins", () => {
    expect(storeScreenContributions(entries)).toEqual([
      {
        extensionId: "service.collections",
        object: "cobros",
        view: "records",
        hidden: false,
      },
    ]);
    expect(storeScreenFor("cobros", "records", entries)).toMatchObject({
      extensionId: "service.collections",
    });
    expect(storeScreenFor("cobros", "edit", entries)).toBeUndefined();
    expect(storeScreenFor("otros", "records", entries)).toBeUndefined();
  });

  it("keeps a collection's records view when a named workspace shares it", () => {
    const named = {
      ...entries[0],
      manifest: { id: "custom.summary" },
      screens: [{ object: "cobros", path: "summary", view: "" }],
    };
    expect(
      storeScreenFor("cobros", "records", [named, ...entries]),
    ).toMatchObject({ extensionId: entries[0].manifest.id });
    expect(storeScreenFor("cobros", "records", [named])).toBeUndefined();
  });

  it("detects store-owned objects and hidden screens", () => {
    expect(isStorePluginScreen("cobros", entries)).toBe(true);
    expect(isStorePluginScreen("contracts", entries)).toBe(false);
    expect(isStorePluginScreen("cobros", undefined)).toBe(false);
    expect(storeScreenDefaultHidden("cobros", entries)).toBe(false);
  });

  it("prefers the first enabled dedicated binding over fallbacks, including hidden ones", () => {
    const make = (
      id: string,
      fallback: boolean,
      hidden: boolean,
      enabled = true,
    ) => ({
      manifest: { id },
      builtIn: false,
      store: true,
      screens: [{ object: "shared", view: "records", fallback, hidden }],
      installed: { enabled },
    });
    const fallback = make("fallback", true, false);
    const dedicated = make("dedicated", false, true);
    const disabled = make("disabled", false, false, false);
    const second = make("second", false, false);
    for (const list of [
      [fallback, dedicated, disabled],
      [disabled, dedicated, fallback],
    ]) {
      expect(storeScreenFor("shared", "records", list)).toMatchObject({
        extensionId: "dedicated",
        hidden: true,
      });
      expect(storeScreenDefaultHidden("shared", list)).toBe(true);
    }
    expect(
      storeScreenFor("shared", "records", [disabled, fallback]),
    ).toMatchObject({ extensionId: "fallback" });
    expect(storeScreenFor("shared", "records", [disabled])).toBeUndefined();
    expect(
      storeScreenFor("shared", "records", [fallback, second, dedicated]),
    ).toMatchObject({ extensionId: "second" });
    expect(
      storeScreenFor("shared", "edit", [fallback, dedicated]),
    ).toBeUndefined();
  });
});

import { localizedExtensionObjectLabel } from "../extension-screens";
it("preserves labels without a compiled catalog to translate them", () => {
  expect(
    localizedExtensionObjectLabel("service_claims", "Incidentes", "en"),
  ).toBe("Incidentes");
  expect(
    localizedExtensionObjectLabel("service_claims", "My claims", "pt"),
  ).toBe("My claims");
  expect(localizedExtensionObjectLabel("custom", "Incidentes", "en")).toBe(
    "Incidentes",
  );
});
