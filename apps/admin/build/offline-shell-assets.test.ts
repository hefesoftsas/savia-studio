import { expect, it } from "vitest";
import {
  collectOfflineShellAssets,
  offlineShellManifest,
} from "./offline-shell-assets";

it("keeps the emitted stylesheet and rejects a missing JavaScript placeholder", () => {
  const page = { url: "index.html", revision: "page" };
  const style = { url: "assets/table.css", revision: "style" };
  const icon = { url: "icon.png", revision: "icon" };
  const entries = [
    page,
    style,
    icon,
    { url: "assets/optional.js", revision: "optional" },
    { url: "flows-ui/index.html", revision: "flows" },
  ];
  const required = new Map([[style.url, 20]]);
  expect(offlineShellManifest(entries, required)).toEqual([page, style, icon]);
  required.set("assets/table.js", 0);
  expect(() => offlineShellManifest(entries, required)).toThrow(
    "Missing offline shell assets: assets/table.js",
  );
});

it("leaves legacy artwork online while keeping the current logo fallback, icons and splash offline", () => {
  const current = [
    "savia-logo-large-480.webp",
    "savia-logo-large.png",
    "apple-touch-icon-v5.png",
    "savia-icon-192-v3.png",
    "savia-icon-512-v3.png",
    "savia-maskable-192-v5.png",
    "savia-maskable-512-v5.png",
    "savia-splash-192-v1.png",
    "favicon-32-v3.png",
    "site.webmanifest",
  ].map((url) => ({ url }));
  const legacy = [
    "logo.png",
    ...[3, 4].flatMap((version) => [
      `apple-touch-icon-v${version}.png`,
      `savia-maskable-192-v${version}.png`,
      `savia-maskable-512-v${version}.png`,
    ]),
  ].map((url) => ({ url }));
  expect(offlineShellManifest([...legacy, ...current], new Map())).toEqual(
    current,
  );
  expect(offlineShellManifest(legacy, new Map([["logo.png", 1]]))).toEqual([
    { url: "logo.png" },
  ]);
});

it("precaches record routes and their static closure without traversing optional editors or icon catalogs", () => {
  const chunk = (
    name: string,
    facadeModuleId: string,
    imports: string[] = [],
    dynamicImports: string[] = [],
    css: string[] = [],
  ) => ({
    type: "chunk" as const,
    fileName: name,
    facadeModuleId,
    imports,
    dynamicImports,
    code: "code",
    isEntry: name === "entry.js",
    viteMetadata: { importedCss: new Set(css) },
  });
  const style = (name: string) => ({
    type: "asset" as const,
    fileName: name,
    source: new TextEncoder().encode(".card{display:block}"),
  });
  const bundle = {
    "office.js": {
      ...chunk("office.js", "/office/index.html", ["office-engine.js"]),
      isEntry: true,
    },
    "pluginEditor.js": {
      ...chunk(
        "pluginEditor.js",
        "/plugin-editor.html",
        ["extension-host.js"],
        [],
        ["plugin-editor.css"],
      ),
      isEntry: true,
    },
    "extension-host.js": chunk("extension-host.js", "extension-host"),
    "office-engine.js": chunk(
      "office-engine.js",
      "/features/office/office-engine.ts",
    ),
    "entry.js": chunk(
      "entry.js",
      "/src/main.tsx",
      ["shared.js"],
      ["crm.js"],
      ["main.css"],
    ),
    "refresh.js": chunk("refresh.js", "/src/auth/initial-refresh.ts", [
      "session.js",
    ]),
    "session.js": chunk("session.js", "session"),
    "private-app.js": chunk("private-app.js", "/src/app.tsx", ["shared.js"]),
    "management.js": chunk("management.js", "/api/administration-providers.ts"),
    "guide.js": chunk("guide.js", "/components/tour/screen-guide.ts"),
    "tenants.js": chunk("tenants.js", "/tenants/tenant-pages.tsx", [
      "tenant-form.js",
    ]),
    "tenant-form.js": chunk("tenant-form.js", "tenant-form"),
    "sidebar-drag.js": chunk(
      "sidebar-drag.js",
      "/components/admin/sidebar-drag.tsx",
      ["sortable.js"],
    ),
    "sortable.js": chunk("sortable.js", "sortable"),
    "install-steps.js": chunk("install-steps.js", "/pwa/pwa-install-steps.tsx"),
    "registration.js": chunk(
      "registration.js",
      "/pwa/register-service-worker.ts",
    ),
    "public.js": chunk("public.js", "/public-forms/public-form-page.tsx"),
    "crm.js": chunk(
      "crm.js",
      "/studio/studio-page.tsx",
      [],
      ["records.js", "studio.js", "replica.js", "spreadsheet.js"],
    ),
    "office-home.js": chunk(
      "office-home.js",
      "/office-suite/office-suite-page.tsx",
      ["office-api.js"],
      ["office-engine.js", "office-share.js"],
    ),
    "office-share.js": chunk(
      "office-share.js",
      "/office-suite/office-share-panel.tsx",
    ),
    "office-api.js": chunk("office-api.js", "/office/office-api.ts"),
    "pages-home.js": chunk(
      "pages-home.js",
      "/pages/pages-page.tsx",
      ["list.js"],
      ["archive.js", "editor.js"],
    ),
    "list.js": chunk("list.js", "/pages/index-client.ts"),
    "archive.js": chunk("archive.js", "/pages/page-archive.tsx", [
      "archive-dialog.js",
    ]),
    "archive-dialog.js": chunk("archive-dialog.js", "archive-dialog"),
    "audit.js": chunk("audit.js", "/studio-engine/audit-panel.tsx"),
    "plugin-frame.js": {
      ...chunk("plugin-frame.js", "", ["plugin-bridge.js"]),
      facadeModuleId: null,
      moduleIds: ["/studio-engine/custom-plugin-frame.tsx"],
    },
    "plugin-bridge.js": chunk("plugin-bridge.js", "plugin-bridge"),
    "replica.js": chunk("replica.js", "/local-data/workspace-runtime.ts", [
      "store.js",
    ]),
    "store.js": chunk("store.js", "/local-data/store.ts"),
    "validation.js": chunk(
      "validation.js",
      "/packages/studio-shared/src/record-validation.ts",
      ["patterns.js"],
    ),
    "patterns.js": chunk("patterns.js", "patterns"),
    "spreadsheet.js": chunk(
      "spreadsheet.js",
      "/studio-engine/collection-import-wizard.tsx",
    ),
    "records.js": chunk(
      "records.js",
      "/studio-engine/records.tsx",
      ["table.js"],
      ["editor.js", "rich-text.js", "windowed.js", "drawer.js", "csv.js"],
      ["records.css"],
    ),
    "csv.js": chunk("csv.js", "/node_modules/jsonexport/dist/index.js"),
    "drawer.js": chunk("drawer.js", "/components/ui/drawer.tsx", ["vaul.js"]),
    "vaul.js": chunk("vaul.js", "vaul"),
    "windowed.js": chunk("windowed.js", "/components/admin/windowed-rows.tsx", [
      "virtual.js",
    ]),
    "virtual.js": chunk("virtual.js", "@tanstack/react-virtual"),
    "rich-text.js": chunk(
      "rich-text.js",
      "/studio-engine/rich-text-markdown.tsx",
      ["markdown.js"],
    ),
    "markdown.js": chunk("markdown.js", "react-markdown"),
    "detail.js": chunk("detail.js", "/studio-engine/record-detail.tsx"),
    "form.js": chunk("form.js", "/studio-engine/collection-record-form.tsx"),
    "shared.js": chunk("shared.js", "shared", [], [], ["shared.css"]),
    "table.js": chunk("table.js", "table", ["shared.js"]),
    "studio.js": chunk("studio.js", "/studio-engine/screen-manager.tsx"),
    "editor.js": chunk("editor.js", "editor", [], ["icon.js"], ["editor.css"]),
    "icon.js": chunk("icon.js", "lucide/icon"),
    "main.css": style("main.css"),
    "shared.css": style("shared.css"),
    "records.css": style("records.css"),
    "editor.css": style("editor.css"),
    "plugin-editor.css": style("plugin-editor.css"),
  };
  const assets = collectOfflineShellAssets(bundle);
  expect([...assets.keys()].sort()).toEqual(
    [
      "entry.js",
      "private-app.js",
      "refresh.js",
      "office-home.js",
      "office-share.js",
      "office-api.js",
      "pages-home.js",
      "list.js",
      "archive.js",
      "archive-dialog.js",
      "session.js",
      "management.js",
      "guide.js",
      "tenants.js",
      "tenant-form.js",
      "sidebar-drag.js",
      "sortable.js",
      "install-steps.js",
      "registration.js",
      "crm.js",
      "audit.js",
      "plugin-frame.js",
      "plugin-bridge.js",
      "replica.js",
      "store.js",
      "validation.js",
      "patterns.js",
      "records.js",
      "csv.js",
      "rich-text.js",
      "drawer.js",
      "vaul.js",
      "windowed.js",
      "virtual.js",
      "markdown.js",
      "detail.js",
      "form.js",
      "shared.js",
      "table.js",
      "main.css",
      "shared.css",
      "records.css",
    ].sort(),
  );
  expect(assets.get("records.css")).toBe(
    bundle["records.css"].source.byteLength,
  );
});

it("retains deferred editor and plugin controls, including shared chunks with no facade", () => {
  const routes = [
    "/pages/pages-delete-dialog.tsx",
    "/studio-engine/screen-management-page.tsx",
    "/studio-engine/compiled-extension-screen.tsx",
    "/studio-engine/pending-record-attachments.tsx",
    "/studio-engine/record-actions.tsx",
    "/studio-engine/public-quote-action.tsx",
  ];
  const bundle = Object.fromEntries(
    routes.map((route) => {
      const fileName = route.slice(1) + ".js";
      return [
        fileName,
        {
          type: "chunk" as const,
          fileName,
          moduleIds: ["/src/features" + route],
          imports: ["dependency.js"],
          dynamicImports: ["optional.js"],
        },
      ];
    }),
  );
  const shared = (fileName: string) => ({
    type: "chunk" as const,
    fileName,
    moduleIds: [],
  });
  const assets = collectOfflineShellAssets({
    ...bundle,
    "dependency.js": shared("dependency.js"),
    "optional.js": shared("optional.js"),
  });
  expect([...assets.keys()].sort()).toEqual(
    [...Object.keys(bundle), "dependency.js"].sort(),
  );
});
