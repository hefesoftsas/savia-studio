// @vitest-environment node
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { expect, it } from "vitest";
import { nativePolyglotEntries } from "./polyglot-entries";
import { createAppI18nProvider } from "../src/lib/i18nProvider";
import { getMessages } from "../src/i18n/locales";

function phraseKeys(value: unknown, prefix = ""): string[] {
  if (typeof value === "string") return [prefix];
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, item]) =>
    phraseKeys(item, prefix ? prefix + "." + key : key),
  );
}

it("bundles Polyglot without the entries shim and preserves every locale's phrases and plurals", async () => {
  const src = fileURLToPath(new URL("../src", import.meta.url));
  const result = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [nativePolyglotEntries()],
    resolve: { alias: { "@": src } },
    build: {
      write: false,
      lib: { entry: src + "/lib/i18nProvider.ts", formats: ["es"] },
    },
  });
  const chunks = (Array.isArray(result) ? result : [result])
    .flatMap((x) => x.output)
    .filter((x) => x.type === "chunk");
  expect(chunks).toHaveLength(1);
  const ids = chunks[0].moduleIds.map((id) => id.replaceAll("\\", "/"));
  expect(ids.some((id) => id.endsWith("/node-polyglot/index.js"))).toBe(true);
  expect(ids.some((id) => id.includes("/node_modules/object.entries/"))).toBe(
    false,
  );
  const url =
    "data:text/javascript;base64," +
    Buffer.from(chunks[0].code).toString("base64");
  const compiled = await import(/* @vite-ignore */ url);
  const provider = compiled.createAppI18nProvider();
  for (const locale of ["es", "en", "pt"] as const) {
    const original = createAppI18nProvider(locale);
    await provider.changeLocale(locale);
    expect(provider.getLocale()).toBe(locale);
    const keys = phraseKeys(getMessages(locale));
    expect(keys.length).toBeGreaterThan(100);
    for (const smart_count of [0, 1, 2]) {
      const params = { smart_count, name: "Ada", resource: "contacts" };
      expect(keys.map((k) => provider.translate(k, params))).toEqual(
        keys.map((k) => original.translate(k, params)),
      );
    }
  }
});
