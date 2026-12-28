import { expect, it } from "vitest";
import { routeStyles } from "./route-styles";

function transform(path: string, code = "export {};") {
  const transform = routeStyles().transform;
  if (typeof transform !== "function")
    throw new Error("Expected a style transform");
  return Reflect.apply(transform, {}, [code, path]);
}

it("keeps the initial utility sheet and lazy features in sync across environments", () => {
  const root = "/repo/apps/admin/src/";
  const css = transform(root + "styles/globals.css", '@import "tailwindcss";');
  expect(css).toContain('@import "tailwindcss" source(none);');
  expect(css).toContain("pages/pages-page.tsx");
  expect(css).toContain("office-suite");
  for (const file of [
    "pages/pages-page.tsx",
    "pages/pages-sidebar.tsx",
    "office-suite/office-suite-page.tsx",
    "studio-engine/records.tsx",
  ]) {
    expect(transform(root + "features/" + file)).toBeUndefined();
  }
  for (const file of [
    "pages/page-archive.tsx",
    "pages/document-pane.tsx",
    "other/new-feature.tsx?import",
  ]) {
    const id = root + "features/" + file;
    expect(transform(id)).toBe(
      'import "@/styles/feature-utilities.css";\nexport {};',
    );
    expect(transform(id.replaceAll("/", "\\"))).toBe(transform(id));
  }
  expect(transform(root + "features/pages/index-client.ts")).toBeUndefined();
  expect(transform("/external/src/features/other/screens.tsx")).toBeUndefined();
});
