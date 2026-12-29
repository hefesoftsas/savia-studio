import { describe, expect, it } from "vitest";
import { extensionManifestSchema } from "../src/extension-registry";
import {
  pluginCategoriesSchema,
  pluginCategoryId,
} from "../src/plugin-categories";

const manifest = {
  format: "savia.extension",
  formatVersion: 1,
  id: "custom.example",
  version: "1.0.0",
  label: "Example",
  description: "Example plugin",
  requires: [],
  apiVersion: 1,
};

describe("plugin categories", () => {
  it("preserves legacy manifests and parses trimmed names and localized categories", () => {
    expect(extensionManifestSchema.parse(manifest)).not.toHaveProperty(
      "categories",
    );
    const categories = [
      " Travel ",
      "Customer support",
      "bi",
      {
        id: "health_care",
        label: " Health care ",
        labels: { es: " Salud ", en: "Health", pt: "Saúde" },
      },
    ];
    expect(
      extensionManifestSchema.parse({ ...manifest, categories }).categories,
    ).toEqual([
      "Travel",
      "Customer support",
      "bi",
      {
        id: "health_care",
        label: "Health care",
        labels: { es: "Salud", en: "Health", pt: "Saúde" },
      },
    ]);
  });

  it("normalizes IDs consistently without changing the input", () => {
    const category = { id: "customer-support", label: "Support" };
    expect(pluginCategoryId(category)).toBe("customer-support");
    expect(category).toEqual({ id: "customer-support", label: "Support" });
    expect(pluginCategoryId("  CAFE\u0301   Support  ")).toBe("café support");
    expect(
      pluginCategoriesSchema.safeParse([
        "Café  Support",
        " CAFE\u0301 support ",
      ]).success,
    ).toBe(false);
    expect(
      pluginCategoriesSchema.safeParse([
        "BI",
        { id: "bi", label: "Business intelligence" },
      ]).success,
    ).toBe(false);
  });

  it("rejects invalid arrays, fields, IDs, and control characters", () => {
    for (const categories of [
      [],
      Array.from({ length: 13 }, (_, index) => `Category ${index}`),
      [""],
      ["   "],
      ["a".repeat(61)],
      ["a\nb"],
      ["a\u007fb"],
      [null],
      [{ id: "UPPER", label: "Label" }],
      [{ id: "a".repeat(49), label: "Label" }],
      [{ id: "valid", label: "" }],
      [{ id: "valid", label: "Label", labels: { fr: "Label" } }],
      [{ id: "valid", label: "Label", labels: { es: "a".repeat(61) } }],
      [{ id: "valid", label: "Label", extra: true }],
    ])
      expect(
        pluginCategoriesSchema.safeParse(categories).success,
        JSON.stringify(categories),
      ).toBe(false);
    expect(
      pluginCategoriesSchema.safeParse(
        Array.from({ length: 12 }, (_, index) => `Category ${index}`),
      ).success,
    ).toBe(true);
  });
});
