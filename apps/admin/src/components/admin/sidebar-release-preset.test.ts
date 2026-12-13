import { describe, expect, it } from "vitest";
import type { SidebarPresetSection } from "@savia/studio-shared/sidebar-preset";
import { pluginScreenKey } from "@savia/studio-shared/plugin-screens";
import { defaultSidebarNavigationLayout } from "./sidebar-navigation-layout";
import {
  applySidebarPreset,
  mergeSidebarPresetSections,
  resolvePluginAutoSubmenus,
  resolveSidebarPreset,
} from "./sidebar-release-preset";

const sections: readonly SidebarPresetSection[] = [
  {
    id: "sales",
    label: "Ventas",
    labels: { en: "Sales", pt: "Vendas" },
    screens: ["opportunities", "quotes", "opportunities"],
    submenus: [
      {
        id: "service",
        label: "Servicio",
        labels: { en: "Service" },
        screens: ["claims", "missing"],
      },
      { id: "empty", label: "Empty", screens: ["hidden"] },
    ],
  },
  { id: "empty-section", label: "Empty", screens: ["missing"] },
  { id: "operations", label: "Operación", screens: ["claims"] },
];

const page = (tenantId: number, name: string) =>
  `page:${encodeURIComponent(tenantId)}:${name}` as const;

describe("release sidebar preset helpers", () => {
  it("resolves only authorized visible screens and omits empty menus and sections", () => {
    expect(
      resolveSidebarPreset(sections, 42, [
        page(42, "opportunities"),
        page(42, "claims"),
        "dashboard",
      ]),
    ).toEqual([
      {
        id: "custom:preset-42-sales",
        label: "Ventas",
        items: [page(42, "opportunities")],
        submenus: [
          {
            id: "service",
            label: "Servicio",
            items: [page(42, "claims")],
          },
        ],
      },
    ]);
  });

  it("localizes section and submenu labels and clamps long section labels", () => {
    const localized = resolveSidebarPreset(
      [
        {
          id: "very_long_section_id_with_extra_characters_for_truncation",
          label: "Nombre muy largo de sección operativa de pruebas",
          labels: {
            en: "Very long localized operational section title exceeding limit",
          },
          submenus: [
            {
              id: "sub",
              label: "Submenú",
              labels: { en: "Submenu" },
              screens: ["claims"],
            },
          ],
        },
      ],
      42,
      [page(42, "claims")],
      "en-US",
    );
    expect(localized).toHaveLength(1);
    expect(localized[0].id).toMatch(/^custom:[a-z0-9_-]{1,48}$/);
    expect(localized[0].label.length).toBeLessThanOrEqual(40);
    expect(localized[0].label).toBe("Very long localized operational section");
    expect(localized[0].submenus[0].label).toBe("Submenu");
  });

  it("merges catalog sections with plugin sections without duplicating screens", () => {
    const merged = mergeSidebarPresetSections(
      [
        {
          id: "portfolio",
          label: "Cartera",
          submenus: [{ id: "payments", label: "Pagos", screens: ["pagos"] }],
        },
      ],
      [
        {
          id: "portfolio",
          label: "Cartera",
          submenus: [
            {
              id: "payments",
              label: "Pagos",
              screens: ["pagos", "remissions"],
            },
            { id: "accounting", label: "Contabilidad", screens: ["ledger"] },
          ],
        },
        {
          id: "procurement",
          label: "Licitaciones",
          screens: ["procurement_projects"],
        },
      ],
    );

    expect(merged).toEqual([
      {
        id: "portfolio",
        label: "Cartera",
        screens: [],
        submenus: [
          { id: "payments", label: "Pagos", screens: ["pagos", "remissions"] },
          { id: "accounting", label: "Contabilidad", screens: ["ledger"] },
        ],
      },
      {
        id: "procurement",
        label: "Licitaciones",
        screens: ["procurement_projects"],
        submenus: [],
      },
    ]);
  });

  it("resolves auto-grouped plugin submenus with at least two remaining screens", () => {
    const auto = resolvePluginAutoSubmenus(
      [
        {
          id: "plugin-suite",
          label: "Suite",
          labels: { en: "Suite EN" },
          screens: ["alpha", "beta", "gamma"],
        },
        {
          id: "plugin-narrow",
          label: "Narrow",
          screens: ["beta", "delta"],
        },
      ],
      7,
      [page(7, "alpha"), page(7, "beta"), page(7, "gamma"), page(7, "delta")],
      new Set([page(7, "alpha")]),
      "en",
    );

    expect(auto).toEqual([
      {
        id: "plugin-suite",
        label: "Suite EN",
        items: [page(7, "beta"), page(7, "gamma")],
      },
    ]);
  });

  it("resolves all 44 named route entries only for the authorized tenant", () => {
    const routeKeys = Array.from({ length: 44 }, (_, index) =>
      pluginScreenKey(
        `example.plugin${Math.floor(index / 11) + 1}`,
        `route_${index + 1}`,
      ),
    );
    const groups: SidebarPresetSection[] = Array.from(
      { length: 4 },
      (_, index) => ({
        id: `plugin-${index + 1}`,
        label: `Plugin ${index + 1}`,
        screens: routeKeys.slice(index * 11, (index + 1) * 11),
      }),
    );
    const visibleForTenant = routeKeys.map((key) => page(42, key));
    const resolved = resolveSidebarPreset(groups, 42, visibleForTenant);

    expect(resolved.flatMap((section) => section.items)).toEqual(
      visibleForTenant,
    );
    expect(resolveSidebarPreset(groups, 43, visibleForTenant)).toEqual([]);
  });

  it("returns no preset when there is no tenant or visible matching page", () => {
    expect(
      resolveSidebarPreset(sections, undefined, [page(42, "quotes")]),
    ).toEqual([]);
    expect(
      resolveSidebarPreset(sections, 42, [page(7, "opportunities")]),
    ).toEqual([]);
  });

  it("adds only unassigned items while preserving user blocks and hidden IDs", () => {
    const base = defaultSidebarNavigationLayout();
    const layout = {
      ...base,
      blocks: base.blocks.flatMap((block) =>
        block.kind === "builtin" && block.id === "operation"
          ? [
              block,
              {
                kind: "custom" as const,
                id: "custom:personal" as const,
                label: "My links",
                items: [page(42, "quotes")],
                collapsed: true,
              },
            ]
          : [block],
      ),
      hiddenItems: [page(42, "claims")],
    };
    const preset = resolveSidebarPreset(sections, 42, [
      page(42, "opportunities"),
      page(42, "quotes"),
      page(42, "claims"),
    ]);

    const result = applySidebarPreset(layout, preset);
    expect(result.blocks).toEqual([
      ...layout.blocks.slice(0, 1),
      {
        kind: "custom",
        id: "custom:preset-42-sales",
        label: "Ventas",
        items: [page(42, "opportunities"), page(42, "claims")],
        collapsed: true,
      },
      ...layout.blocks.slice(1),
    ]);
    expect(result.hiddenItems).toEqual([page(42, "claims")]);
    expect(layout.blocks[1]).toMatchObject({
      id: "custom:personal",
      label: "My links",
      items: [page(42, "quotes")],
      collapsed: true,
    });
  });

  it("keeps existing managed block position, label, collapse, and item placement; is idempotent", () => {
    const base = defaultSidebarNavigationLayout();
    const managed = {
      kind: "custom" as const,
      id: "custom:preset-42-sales" as const,
      label: "My renamed sales",
      items: [page(42, "quotes")],
      collapsed: false,
    };
    const layout = {
      ...base,
      blocks: base.blocks.flatMap((block) =>
        block.kind === "builtin" && block.id === "productivity"
          ? [managed, block]
          : [block],
      ),
    };
    const preset = resolveSidebarPreset(sections, 42, [
      page(42, "opportunities"),
      page(42, "quotes"),
      page(42, "claims"),
    ]);

    const result = applySidebarPreset(layout, preset);
    expect(result.blocks.find((block) => block.id === managed.id)).toEqual({
      ...managed,
      items: [
        page(42, "quotes"),
        page(42, "opportunities"),
        page(42, "claims"),
      ],
    });
    expect(
      result.blocks.indexOf(
        result.blocks.find((block) => block.id === managed.id)!,
      ),
    ).toBe(layout.blocks.indexOf(managed));
    expect(applySidebarPreset(result, preset)).toEqual(result);
  });

  it("isolates managed sections by tenant and moves placed items only in all mode", () => {
    const base = defaultSidebarNavigationLayout();
    const layout = {
      ...base,
      blocks: base.blocks.map((block) =>
        block.kind === "builtin" && block.id === "operation"
          ? {
              ...block,
              items: [
                ...block.items,
                page(42, "opportunities"),
                page(7, "opportunities"),
              ],
            }
          : block,
      ),
    };
    const preset = resolveSidebarPreset(sections, 7, [
      page(7, "opportunities"),
      page(7, "quotes"),
    ]);

    const unassigned = applySidebarPreset(layout, preset);
    expect(
      unassigned.blocks.find((block) => block.id === "operation")?.items,
    ).toContain(page(42, "opportunities"));
    expect(
      unassigned.blocks.find((block) => block.id === "operation")?.items,
    ).toContain(page(7, "opportunities"));
    expect(
      unassigned.blocks.find((block) => block.id === "custom:preset-7-sales")
        ?.items,
    ).toEqual([page(7, "quotes")]);

    const all = applySidebarPreset(layout, preset, "all");
    expect(
      all.blocks.find((block) => block.id === "operation")?.items,
    ).toContain(page(42, "opportunities"));
    expect(
      all.blocks.find((block) => block.id === "operation")?.items,
    ).not.toContain(page(7, "opportunities"));
    expect(
      all.blocks.find((block) => block.id === "custom:preset-7-sales")?.items,
    ).toEqual([page(7, "opportunities"), page(7, "quotes")]);
  });
});
