// @vitest-environment node
import { expect, it } from "vitest";
import { compiledSlots } from "./workspace-modules";

it("only compiles direct named exports of local, first-party feature entries", () => {
  const release = {
    id: "custom.personal-pages",
    version: "2.0.0",
    assets: [{ name: "screen.js", sha256: "a".repeat(64) }],
  };
  const source =
    'export { PagesPage } from "@/features/pages/pages-page";\nexport { PagesSidebar } from "@/features/pages/pages-sidebar";';
  const entries = compiledSlots(source, release);
  expect(entries).toHaveLength(2);
  expect(entries[0]).toContain(
    JSON.stringify(JSON.stringify([release, "PagesPage"])),
  );
  expect(entries[0]).toContain("@/features/pages/pages-page");
  expect(entries[0]).not.toContain("PagesSidebar");
  expect(entries[1]).toContain(
    JSON.stringify(JSON.stringify([release, "PagesSidebar"])),
  );
  for (const extra of [
    'console.log("setup");',
    'export * from "@/features/pages/save-link-page";',
    'export { Page as Alias } from "@/features/pages/other";',
    'export { Member } from "another-package";',
    'import "@/features/pages/style.css";',
    "export const flag = true;",
  ])
    expect(compiledSlots(source + extra, release)).toEqual([]);
});
