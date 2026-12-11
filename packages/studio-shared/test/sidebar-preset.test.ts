import { describe, expect, it } from "vitest";
import { storeJsonSchema } from "../src/plugin-store";
import {
  clampSidebarSectionLabel,
  filterPluginSidebarNavigation,
  localizedSidebarLabel,
  sanitizeSidebarPresetBlockId,
} from "../src/sidebar-preset";

describe("sidebar-preset shared helpers", () => {
  it("keeps only authorized collection icons and pages in shared-only navigation", () => {
    const navigation = filterPluginSidebarNavigation(
      {
        sections: [
          {
            id: "ops",
            label: "Operations",
            screens: ["items", "plugin:custom.demo:report"],
          },
        ],
        pluginGroups: [],
        collectionIcons: { items: "box", private: "lock" },
        routeScreens: [
          {
            pluginId: "custom.demo",
            version: "1.0.0",
            id: "report",
            path: "report",
            label: "Report",
            hidden: false,
            object: "items",
          },
        ],
      },
      new Set(["items"]),
    );
    expect(navigation?.sections[0]?.screens).toEqual(["items"]);
    expect(navigation?.collectionIcons).toEqual({ items: "box" });
    expect(navigation?.routeScreens).toBeUndefined();
  });

  it("resolves localized labels with region subtags and fallback", () => {
    const entry = {
      label: "Default",
      labels: { es: "Cartera", en: "Portfolio", pt: "Carteira" },
    };
    expect(localizedSidebarLabel(entry, "es-CO")).toBe("Cartera");
    expect(localizedSidebarLabel(entry, "en_US")).toBe("Portfolio");
    expect(localizedSidebarLabel(entry, "pt-BR")).toBe("Carteira");
    expect(localizedSidebarLabel(entry, "fr")).toBe("Default");
    expect(localizedSidebarLabel(entry)).toBe("Default");
  });

  it("preserves short safe preset block IDs and sanitizes long or punctuated IDs", () => {
    expect(sanitizeSidebarPresetBlockId(42, "sales")).toBe(
      "custom:preset-42-sales",
    );
    const dotted = sanitizeSidebarPresetBlockId(7, "Insurance.Portfolio/Main");
    expect(dotted).toMatch(/^custom:[a-z0-9_-]{1,48}$/);

    const longA = sanitizeSidebarPresetBlockId(
      12345,
      "very_long_plugin_section_identifier_alpha_one",
    );
    const longB = sanitizeSidebarPresetBlockId(
      12345,
      "very_long_plugin_section_identifier_alpha_two",
    );
    expect(longA).toMatch(/^custom:[a-z0-9_-]{1,48}$/);
    expect(longB).toMatch(/^custom:[a-z0-9_-]{1,48}$/);
    expect(longA).not.toBe(longB);
  });

  it("clamps section labels to 40 characters", () => {
    expect(clampSidebarSectionLabel("  Cartera  ")).toBe("Cartera");
    const long = clampSidebarSectionLabel(
      "Sección operativa de seguros generales y cumplimiento",
    );
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long).toBe("Sección operativa de seguros generales y");
  });

  it("filters plugin navigation strictly to allowed screens", () => {
    const navigation = {
      sections: [
        {
          id: "ops",
          label: "Operación",
          screens: ["allowed_a", "denied_b"],
          submenus: [
            { id: "sub1", label: "Sub 1", screens: ["allowed_c", "denied_d"] },
            { id: "sub2", label: "Sub 2", screens: ["denied_e"] },
          ],
        },
        {
          id: "hidden",
          label: "Oculta",
          screens: ["denied_f"],
        },
      ],
      pluginGroups: [
        { id: "g1", label: "Grupo 1", screens: ["allowed_a", "allowed_c"] },
        { id: "g2", label: "Grupo 2", screens: ["allowed_a", "denied_b"] },
      ],
    };

    expect(
      filterPluginSidebarNavigation(
        navigation,
        new Set(["allowed_a", "allowed_c"]),
      ),
    ).toEqual({
      sections: [
        {
          id: "ops",
          label: "Operación",
          screens: ["allowed_a"],
          submenus: [{ id: "sub1", label: "Sub 1", screens: ["allowed_c"] }],
        },
      ],
      pluginGroups: [
        { id: "g1", label: "Grupo 1", screens: ["allowed_a", "allowed_c"] },
      ],
    });

    expect(
      filterPluginSidebarNavigation(navigation, new Set(["none"])),
    ).toBeUndefined();
    expect(
      filterPluginSidebarNavigation(undefined, new Set(["allowed_a"])),
    ).toBeUndefined();
  });
});

describe("plugin navigation declarations", () => {
  it("accepts localized sections and submenus", () => {
    const parsed = storeJsonSchema.parse({
      format: "savia.store",
      formatVersion: 1,
      navigation: {
        sections: [
          {
            id: "billing",
            label: "Facturación",
            labels: { en: "Billing", pt: "Faturamento" },
            order: 20,
            screens: ["billing_invoices"],
            submenus: [
              {
                id: "reconciliation",
                label: "Conciliaciones",
                labels: { en: "Reconciliation" },
                screens: ["billing_payments", "billing_reconciliation_reports"],
              },
            ],
          },
        ],
      },
    });
    expect(parsed.navigation?.sections).toHaveLength(1);
    expect(parsed.navigation?.sections[0].submenus[0].id).toBe(
      "reconciliation",
    );
  });

  it("rejects empty sections, duplicate IDs, and labels over 40 chars", () => {
    expect(
      storeJsonSchema.safeParse({
        format: "savia.store",
        formatVersion: 1,
        navigation: {
          sections: [{ id: "empty", label: "Vacía" }],
        },
      }).success,
    ).toBe(false);

    expect(
      storeJsonSchema.safeParse({
        format: "savia.store",
        formatVersion: 1,
        navigation: {
          sections: [
            { id: "dup", label: "Uno", screens: ["a"] },
            { id: "dup", label: "Dos", screens: ["b"] },
          ],
        },
      }).success,
    ).toBe(false);

    expect(
      storeJsonSchema.safeParse({
        format: "savia.store",
        formatVersion: 1,
        navigation: {
          sections: [
            {
              id: "ops",
              label: "Operación",
              submenus: [
                { id: "same", label: "Sub 1", screens: ["a"] },
                { id: "same", label: "Sub 2", screens: ["b"] },
              ],
            },
          ],
        },
      }).success,
    ).toBe(false);

    expect(
      storeJsonSchema.safeParse({
        format: "savia.store",
        formatVersion: 1,
        navigation: {
          sections: [
            {
              id: "long",
              label: "X".repeat(41),
              screens: ["a"],
            },
          ],
        },
      }).success,
    ).toBe(false);
  });
});
