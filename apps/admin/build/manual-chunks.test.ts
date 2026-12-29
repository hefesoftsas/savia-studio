// @vitest-environment node
import { build } from "vite";
import { expect, it } from "vitest";
import { shared } from "../scripts/personal-modules.mjs";
import { workspaceModulesPlugin } from "./workspace-modules";
import {
  saviaCodeSplitting,
  adminModuleChunk,
  bootPrimitiveChunk,
  privateContextChunk,
  saviaManualChunk,
} from "./manual-chunks";

it.each([
  { startup: "light", optional: "heavy" },
  {
    startup: "/apps/admin/src/components/ui/button.tsx",
    optional: "/apps/admin/src/realtime/use-realtime-refresh.tsx",
  },
  { startup: "@radix-ui/react-slot", optional: "@radix-ui/react-slider" },
  { startup: "tailwind-merge", optional: "sonner" },
  { startup: "@codingame/editor-runtime", optional: "prettier/standalone" },
])(
  "keeps $optional out of the static $startup dependency closure",
  async ({ startup, optional }) => {
    const resolveFixture = (id: string) =>
      id.startsWith("/") ? id : `/fixture/node_modules/${id}/index.js`;
    const modules: Record<string, string> = {
      "/fixture/entry.js": `import { value } from ${JSON.stringify(startup)}; console.log(value); globalThis.openEditor = () => import(${JSON.stringify(optional)}).then(module => module.editor);`,
      [resolveFixture(startup)]: 'export const value = "BOOT";',
      [resolveFixture(optional)]:
        `import { value } from ${JSON.stringify(startup)}; export const editor = value + "OPTIONAL_EDITOR_SENTINEL";`,
    };
    const result = await build({
      configFile: false,
      logLevel: "silent",
      plugins: [
        {
          name: "fixture",
          enforce: "pre",
          resolveId(id) {
            if (id === startup || id === optional) return resolveFixture(id);
            if (id in modules) return id;
          },
          load: (id) => modules[id],
        },
      ],
      build: {
        write: false,
        minify: false,
        rollupOptions: {
          input: "/fixture/entry.js",
          output: { codeSplitting: saviaCodeSplitting },
        },
      },
    });
    const chunks = (Array.isArray(result) ? result : [result])
      .flatMap((x) => x.output)
      .filter((x) => x.type === "chunk");
    const visited = new Set<string>();
    const visit = (name: string) => {
      if (visited.has(name)) return;
      visited.add(name);
      const chunk = chunks.find((x) => x.fileName === name)!;
      expect(chunk.code).not.toContain("OPTIONAL_EDITOR_SENTINEL");
      chunk.imports.forEach(visit);
    };
    chunks.filter((x) => x.isEntry).forEach((x) => visit(x.fileName));
    expect(
      chunks.some((x) => x.code.includes("OPTIONAL_EDITOR_SENTINEL")),
    ).toBe(true);
  },
);

it("keeps optional workspace exports and routing out of the public locale graph", async () => {
  const entry = "/fixture/main.js";
  const ui = "/fixture/apps/admin/src/i18n/core.ts";
  const shell = "/fixture/apps/admin/src/components/admin/page-skeletons.tsx";
  const library = "/fixture/node_modules/ra-core/dist";
  const store = library + "/store/useStore.js";
  const editor = library + "/form/Editor.js";
  const router = "/fixture/node_modules/react-router-dom/dist/index.mjs";
  const react = "/fixture/node_modules/react/index.js";
  const host = workspaceModulesPlugin();
  // The workspace loader needs the complete package namespace at runtime.
  // The startup entry needs only React and the localization hook.
  const modules: Record<string, string> = {
    [entry]: `import { useLocale } from "${ui}";
      import { render } from "react";
      render(useLocale());
      globalThis.openWorkspace = () => import("${shell}");`,
    [ui]: 'export {useLocale} from "ra-core";',
    [react]: "module.exports = {render: (x) => console.log(x)}",
    [library + "/index.js"]:
      `export * from "${store}"; export * from "${editor}";`,
    [store]: 'export const useLocale = () => "es";',
    [editor]: 'export const Editor = () => "Optional workspace editor";',
    [router]: 'export function Link() {return "Routes"}',
    [shell]: `import {dependencies} from "virtual:savia-workspace-modules";
      import {useLocale} from "ra-core";
      import {Link} from "react-router-dom";
      export async function open() { return [(await dependencies["ra-core"]()).Editor, useLocale, Link]; }`,
    "/fixture/stub.js": "export default {};",
  };
  const result = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [
      { name: host.name, resolveId: host.resolveId, load: host.load },
      {
        name: "shared-dependencies",
        enforce: "pre",
        resolveId(id) {
          if (id in modules) return id;
          if (id === "ra-core") return library + "/index.js";
          if (id === "react") return react;
          if (id === "react-router-dom") return router;
          if (
            shared.includes(id) ||
            id === "@/features/personal-plugins/workspace-plugin-frame"
          )
            return "/fixture/stub.js";
        },
        load: (id) => modules[id],
      },
    ],
    build: {
      write: false,
      rollupOptions: {
        input: entry,
        output: { codeSplitting: saviaCodeSplitting },
      },
    },
  });
  const chunks = [result]
    .flat()
    .flatMap((r) => r.output)
    .filter((chunk) => chunk.type === "chunk");
  const visited = new Set<string>();
  function collect(name: string) {
    if (visited.has(name)) return;
    visited.add(name);
    chunks.find((chunk) => chunk.fileName === name)!.imports.forEach(collect);
  }
  chunks
    .filter((chunk) => chunk.isEntry)
    .forEach((chunk) => collect(chunk.fileName));
  const initial = chunks
    .filter((chunk) => visited.has(chunk.fileName))
    .flatMap((chunk) => chunk.moduleIds);
  expect(initial).toEqual(expect.arrayContaining([react, store]));
  for (const optional of [editor, router]) {
    expect(chunks.some((chunk) => chunk.moduleIds.includes(optional))).toBe(
      true,
    );
    expect(initial).not.toContain(optional);
  }
});

it("matches resolved package paths rather than .bun peer-dependency directory names", () => {
  expect(
    saviaManualChunk(
      "/repo/node_modules/.bun/react-dom@18.3.1_react@18.3.1/node_modules/react-dom/index.js",
    ),
  ).toBe("react-vendor");
  expect(
    saviaManualChunk(
      "/repo/node_modules/.bun/platejs@52.3.15_react-dom@18.3.1_react@18.3.1/node_modules/platejs/dist/index.mjs",
    ),
  ).toBeUndefined();
  expect(
    saviaManualChunk(
      "/repo/node_modules/.bun/@xyflow+react@12.10.2_@types+react-dom@18.3.7_react-dom@18.3.1_react@18.3.1/node_modules/@xyflow/react/dist/esm/index.mjs",
    ),
  ).toBeUndefined();
  expect(
    saviaManualChunk(
      "/repo/node_modules/.bun/@scalar+components@0.29.0_tailwindcss@4.3.3/node_modules/@scalar/components/dist/index.js",
    ),
  ).toBeUndefined();
  expect(
    saviaManualChunk(
      "/repo/node_modules/.bun/vue-sonner@2.0.9_vue@3.5.32/node_modules/vue-sonner/lib/index.mjs",
    ),
  ).toBeUndefined();
  expect(
    saviaManualChunk(
      "/repo/node_modules/.bun/@radix-ui+react-dialog@1.1.15_react-dom@18.3.1_react@18.3.1/node_modules/@radix-ui/react-dialog/dist/index.mjs",
    ),
  ).toBeUndefined();
});

it("keeps Scalar's pinned Tailwind merger with its optional consumer", () => {
  const module = "/repo/node_modules/.bun/tailwind-merge@";
  const suffix = "/node_modules/tailwind-merge/dist/bundle-mjs.mjs";
  expect(saviaManualChunk(module + "3.5.0" + suffix)).toBeUndefined();
  expect(saviaManualChunk(module + "3.6.0" + suffix)).toBe("ui-base");
});

it("keeps public controls and private session hooks in separate chunks", () => {
  const resolve = (path: string) =>
    adminModuleChunk("/repo/apps/admin/src/" + path);
  expect(resolve("components/ui/button.tsx")).toBe("ui-base");
  expect(resolve("i18n/core.ts")).toBe("boot-common");
  expect(resolve("offline/connectivity-status.ts")).toBe("boot-common");
  expect(
    adminModuleChunk("/repo/node_modules/ra-core/dist/store/useStore.js"),
  ).toBe("boot-common");
  expect(
    adminModuleChunk("/repo/node_modules/ra-core/dist/form/Form.js"),
  ).toBeUndefined();
  expect(
    saviaManualChunk("/repo/node_modules/react-router-dom/dist/index.mjs"),
  ).toBe("router-vendor");
  expect(resolve("auth/admin-authorize-url.ts")).toBe("tenant-host");
  expect(resolve("auth/session-generation.ts")).toBe("http-common");
  expect(resolve("preloadable-page.tsx")).toBeUndefined();
  expect(resolve("api/api-client.ts")).toBe("session-hooks");
  expect(resolve("features/tenants/use-current-tenant.ts")).toBe(
    "session-hooks",
  );
  expect(resolve("features/studio-engine/use-lookup-icon.ts")).toBe(
    "session-hooks",
  );
  expect(resolve("components/ui/input.tsx")).toBe("entry-controls");
  expect(resolve("realtime/use-realtime.ts")).toBe("session-hooks");
  expect(resolve("components/admin/table-skeleton.tsx")).toBe("loading-ui");
  expect(resolve("api/request-timeout.ts?import")).toBe("http-common");
  expect(resolve("features/bookings/booking-messages.ts")).toBeUndefined();
  expect(
    adminModuleChunk("/repo/apps/flows/app/src/api/request-timeout.ts"),
  ).toBeUndefined();
});

it("groups only the private React Admin contexts and query client dependencies", () => {
  const core = "/repo/node_modules/.bun/ra-core@5/node_modules/ra-core/dist/";
  expect(privateContextChunk(core + "auth/usePermissions.js?import")).toBe(
    "session-hooks",
  );
  expect(privateContextChunk(core + "i18n/useTranslate.js")).toBeNull();
  expect(privateContextChunk(core + "store/useStore.js")).toBeNull();
  expect(privateContextChunk("/repo/src/auth/usePermissions.js")).toBeNull();
  const query = "/repo/node_modules/@tanstack/query-core/build/modern/";
  expect(saviaManualChunk(query + "queryClient.js")).toBe("query-vendor");
  // Unread notifications share a hook module with the paged inbox.
  expect(saviaManualChunk(query + "infiniteQueryObserver.js")).toBe(
    "query-vendor",
  );
  expect(saviaManualChunk(query + "queriesObserver.js")).toBeUndefined();
  expect(saviaManualChunk(query + "hydration.js")).toBeUndefined();
});

it("groups the small static list icons without bundling the configurable catalog", () => {
  const root = "/repo/node_modules/lucide-react/dist/esm/icons/";
  for (const icon of ["boxes", "arrow-down-a-z", "circle-check", "table-2"]) {
    const path = root + icon + ".mjs";
    expect(saviaManualChunk(path)).toBe("list-icons");
    expect(saviaManualChunk(path + "?savia-configurable-icon")).toBeUndefined();
  }
  // Both public meetings and private tools share these actions.
  for (const icon of [
    "arrow-up-right",
    "check",
    "copy",
    "ellipsis",
    "paperclip",
    "pencil",
    "play",
    "save",
    "share-2",
    "upload",
  ]) {
    expect(saviaManualChunk(root + icon + ".mjs")).toBe("icons");
  }
  expect(saviaManualChunk(root + "rocket.mjs")).toBeUndefined();
  expect(saviaManualChunk(root + "table-2.mjs.map")).toBeUndefined();
  expect(saviaManualChunk(root + "circle-question-mark.mjs")).toBe(
    "loading-ui",
  );
  expect(
    saviaManualChunk(root + "circle-question-mark.mjs?savia-configurable-icon"),
  ).toBeUndefined();
});

it("keeps small display controls separate from session and editor dependencies", () => {
  for (const name of ["alert", "badge", "card", "pagination", "textarea"]) {
    expect(
      adminModuleChunk("/repo/apps/admin/src/components/ui/" + name + ".tsx"),
    ).toBe("display-controls");
  }
  expect(
    adminModuleChunk("/repo/apps/admin/src/components/ui/select.tsx"),
  ).toBeUndefined();
  expect(
    adminModuleChunk("/repo/apps/admin/src/i18n/locales/pagination.ts"),
  ).toBe("display-controls");
  const controls = saviaCodeSplitting.groups.find(
    (group) =>
      typeof group.name === "function" &&
      group.name("/repo/apps/admin/src/components/ui/pagination.tsx") ===
        "display-controls",
  );
  expect(controls?.includeDependenciesRecursively).toBe(false);
});

it("groups small list helpers without pulling in designer or validation code", () => {
  const shared = "/repo/packages/studio-shared/src/";
  for (const name of [
    "canonical-json",
    "record-table-columns",
    "field-label-values",
    "map-location-value",
  ])
    expect(adminModuleChunk(shared + name + ".ts?import")).toBe(
      "record-helpers",
    );
  expect(
    adminModuleChunk(
      "/repo/apps/admin/src/features/studio-engine/table-scroll.ts",
    ),
  ).toBe("record-helpers");
  expect(adminModuleChunk(shared + "record-runtime.ts")).toBe("session-hooks");
  expect(adminModuleChunk(shared + "record-validation.ts")).toBeUndefined();
  expect(
    adminModuleChunk(
      "/repo/apps/admin/src/features/studio-engine/collection-capabilities.ts",
    ),
  ).toBe("record-helpers");
  for (const path of [
    "hooks/use-retry-blocked.ts",
    "features/studio-engine/use-debounced-search.ts",
  ])
    expect(adminModuleChunk("/repo/apps/admin/src/" + path)).toBe(
      "entry-controls",
    );
});

it("keeps optional menu and navigation controls outside the boot primitives", () => {
  const resolve = (name: string) =>
    bootPrimitiveChunk(
      "/repo/node_modules/@radix-ui/" + name + "/dist/index.mjs",
    );
  expect(resolve("react-dismissable-layer")).toBe("boot-primitives");
  expect(resolve("react-primitive")).toBe("boot-primitives");
  expect(resolve("react-label")).toBe("boot-primitives");
  expect(resolve("react-use-size")).toBe("boot-primitives");
  expect(
    bootPrimitiveChunk("/repo/apps/admin/src/components/ui/label.tsx?import"),
  ).toBe("boot-primitives");
  // The mobile sheet and notification bell open dialogs. Switches belong to the organizer.
  expect(resolve("react-dialog")).toBe("boot-primitives");
  expect(resolve("react-switch")).toBeNull();
  expect(resolve("react-collection")).toBeNull();
  expect(resolve("react-menu")).toBeNull();
  expect(resolve("react-dropdown-menu")).toBeNull();
});

it("shares navigation sections and branding without loading icon validation", () => {
  for (const file of [
    "node_modules/ra-core/dist/util/shallowEqual.js",
    "packages/studio-shared/src/screen-navigation-values.ts",
    "packages/tenant-host/src/branding.ts",
    "packages/tenant-host/src/color-theme.ts",
    "apps/admin/src/features/tenant-branding/tenant-branding-provider.tsx",
  ])
    expect(adminModuleChunk("/repo/" + file + "?import")).toBe("session-hooks");
  for (const file of [
    "packages/studio-shared/src/screen-navigation-icons.ts",
    "packages/studio-shared/src/lucide-icon-ids.ts",
    "packages/studio-shared/src/screen-navigation.ts",
    "packages/studio-shared/src/lookup-icons.ts",
    "apps/admin/src/features/tenant-branding/tenant-branding-page.tsx",
  ])
    expect(adminModuleChunk("/repo/" + file)).toBeUndefined();
});

it("shares the collection and keyboard focus helpers without pulling full menus into tabs", () => {
  const group = saviaCodeSplitting.groups[1]!;
  const nameOf = group.name;
  if (typeof nameOf !== "function") throw new Error("Missing isolated groups");
  const resolve = (name: string) =>
    nameOf("/repo/node_modules/@radix-ui/react-" + name + "/dist/index.mjs");
  for (const name of [
    "collection",
    "direction",
    "roving-focus",
    "use-is-hydrated",
  ])
    expect(resolve(name)).toBe("collection-focus");
  expect(resolve("dropdown-menu")).toBeNull();
  expect(resolve("menu")).toBeNull();
  expect(group.includeDependenciesRecursively).toBe(false);
});

it("combines only static Pages home icons and leaves configurable copies lazy", () => {
  const root = "/repo/node_modules/lucide-react/dist/esm/icons/";
  for (const name of ["bookmark", "folder-plus", "info"]) {
    const file = root + name + ".mjs";
    expect(saviaManualChunk(file)).toBe("pages-icons");
    expect(saviaManualChunk(file + "?savia-configurable-icon")).toBeUndefined();
  }
  expect(saviaManualChunk(root + "file-plus-corner.mjs")).toBeUndefined();
});

it("keeps Pages retry entries outside their normal route chunk", () => {
  const root = "/repo/apps/admin/src/features/pages/";
  const group = saviaCodeSplitting.groups[1]!.name;
  if (typeof group !== "function") throw new Error("Missing chunk resolver");
  for (const [file, chunk] of [
    ["pages-page.tsx", "pages-page"],
    ["pages-sidebar.tsx", "pages-home"],
    ["page-actions.ts", "pages-home"],
  ]) {
    expect(group(root + file)).toBe(chunk);
    expect(group(root + file + "?pages-retry")).toBeNull();
  }
});

it("groups only the shell extension contracts and the static download icon", () => {
  expect(
    adminModuleChunk(
      "/repo/packages/studio-shared/src/extension-registry-view.ts",
    ),
  ).toBe("session-hooks");
  expect(
    adminModuleChunk("/repo/packages/studio-shared/src/plugin-api.ts"),
  ).toBeUndefined();
  for (const file of ["index", "runtime"])
    expect(
      adminModuleChunk(`/repo/packages/release-catalog/src/${file}.ts`),
    ).toBeUndefined();
  expect(
    adminModuleChunk("/repo/packages/release-catalog/src/solution.ts"),
  ).toBeUndefined();
  const icon = "/repo/node_modules/lucide-react/dist/esm/icons/download.mjs";
  expect(saviaManualChunk(icon)).toBe("loading-ui");
  expect(saviaManualChunk(icon + "?savia-configurable-icon")).toBeUndefined();
});

it("groups shared navigation helpers while keeping configurable icons independent", () => {
  for (const file of [
    "hooks/use-mobile.ts",
    "hooks/create-media-query-hook.ts",
  ])
    expect(adminModuleChunk("/repo/apps/admin/src/" + file)).toBe("ui-base");
  expect(
    adminModuleChunk("/repo/apps/admin/src/api/embedded-transport.ts"),
  ).toBe("session-hooks");
  expect(
    adminModuleChunk("/repo/apps/admin/src/components/tour/guided-tour.tsx"),
  ).toBe("boot-primitives");
  const icons = "/repo/node_modules/lucide-react/dist/esm/icons/";
  for (const name of [
    "bot",
    "database",
    "folder-open",
    "search",
    "x",
    "puzzle",
  ]) {
    const icon = icons + name + ".mjs";
    expect(saviaManualChunk(icon)).toBe("icons");
    expect(saviaManualChunk(icon + "?savia-configurable-icon")).toBeUndefined();
  }
});

it("groups Office storage marks and format helpers without the editor or unrelated icons", () => {
  const src = "/repo/apps/admin/src/features/";
  const icons = "/repo/node_modules/@thesvg/react/dist/";
  for (const id of [
    src + "office-suite/storage-provider-icon.tsx",
    icons + "google-drive.js",
    icons + "microsoft-onedrive.js",
  ])
    expect(adminModuleChunk(id)).toBe("office-storage-icons");
  for (const id of [
    src + "office/new-office-file.ts",
    "/repo/packages/studio-shared/src/office.ts",
  ])
    expect(adminModuleChunk(id)).toBe("office-formats");
  for (const id of [
    icons + "google-drive-2026.js",
    icons + "dropbox.js",
    src + "office/office-engine.ts",
    src + "office/office-page.tsx",
    src + "office-suite/office-suite-page.tsx",
  ])
    expect(adminModuleChunk(id)).toBeUndefined();
});

it("ships session hooks, private contexts and registry values in one request", async () => {
  const files = [
    "/repo/apps/admin/src/api/api-client.ts",
    "/repo/node_modules/ra-core/dist/auth/usePermissions.js",
    "/repo/packages/studio-shared/src/extension-registry-view.ts",
  ];
  const entry = "/repo/entry.js";
  const result = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [
      {
        name: "private-imports",
        enforce: "pre",
        resolveId: (id) => (id === entry || files.includes(id) ? id : null),
        load(id) {
          if (id === entry)
            return files.map((file) => `import "${file}";`).join("\n");
          if (files.includes(id)) return `console.log("${id}");`;
        },
      },
    ],
    build: {
      write: false,
      rollupOptions: {
        input: entry,
        output: { codeSplitting: saviaCodeSplitting },
      },
    },
  });
  const chunks = [result]
    .flat()
    .flatMap((r) => r.output)
    .filter(
      (chunk) =>
        chunk.type === "chunk" &&
        chunk.moduleIds.some((id) => files.includes(id)),
    );
  expect(chunks).toHaveLength(1);
  expect(chunks[0]?.fileName).toMatch(/^assets\/session-hooks-/);
  expect(chunks[0]?.type === "chunk" && chunks[0].moduleIds).toEqual(
    expect.arrayContaining(files),
  );
});

it("keeps positioned labels separate from shared form controls and private hooks", () => {
  for (const path of [
    "apps/admin/src/components/ui/tooltip.tsx",
    "node_modules/@floating-ui/dom/dist/floating-ui.dom.mjs",
    "node_modules/@radix-ui/react-popper/dist/index.mjs",
    "node_modules/@radix-ui/react-tooltip/dist/index.mjs",
  ])
    expect(adminModuleChunk("/repo/" + path)).toBe("positioned-labels");
  for (const file of [
    "components/ui/input.tsx",
    "features/pages/pages-sidebar-messages.ts",
  ]) {
    expect(adminModuleChunk("/repo/apps/admin/src/" + file)).toBe(
      "entry-controls",
    );
  }
  expect(
    adminModuleChunk(
      "/repo/apps/admin/src/features/bookings/booking-access-messages.ts",
    ),
  ).toBeUndefined();
  expect(
    adminModuleChunk(
      "/repo/apps/admin/src/features/studio-engine/compact-brand-icon-data.ts",
    ),
  ).toBeUndefined();
  expect(
    saviaManualChunk(
      "/repo/apps/admin/src/features/studio-engine/compact-brand-icon.ts",
    ),
  ).toBeUndefined();
  expect(
    adminModuleChunk(
      "/repo/node_modules/@radix-ui/react-popover/dist/index.mjs",
    ),
  ).toBeUndefined();
  for (const icon of ["arrow-up", "arrow-down"]) {
    const path =
      "/repo/node_modules/lucide-react/dist/esm/icons/" + icon + ".mjs";
    expect(saviaManualChunk(path)).toBe("icons");
    expect(saviaManualChunk(path + "?savia-configurable-icon")).toBeUndefined();
  }
});

it("combines the Studio list transport and captions without eager history or designer UI", () => {
  const root = "/repo/apps/admin/src/";
  const group = saviaCodeSplitting.groups[1]!;
  const resolve = group.name;
  if (typeof resolve !== "function") throw new Error("Missing isolated groups");
  expect(group.includeDependenciesRecursively).toBe(false);
  for (const file of [
    "api.ts",
    "record-path.ts",
    "record-history-client.ts",
    "runtime.ts",
  ]) {
    expect(resolve(root + "features/studio-engine/" + file)).toBe("studio-api");
  }
  for (const file of ["record-list.ts", "studio-screen-actions.ts"]) {
    expect(resolve(root + "i18n/locales/" + file)).toBe("record-list");
  }
  for (const file of [
    "features/studio-engine/record-history.tsx",
    "features/studio-engine/record-history-settings-form.tsx",
    "i18n/locales/studio.ts",
    "i18n/locales/records.ts",
  ]) {
    expect(resolve(root + file)).toBeNull();
  }
  const star = "/repo/node_modules/lucide-react/dist/esm/icons/star.mjs";
  expect(resolve(star)).toBe("record-list");
  expect(resolve(star + "?savia-configurable-icon")).toBeNull();
});

it("initializes shared navigation and registry exports before the hosted catalog", async () => {
  const entry = "/repo/entry.js";
  const catalog = "/repo/packages/release-catalog/src/runtime.ts";
  const shared = "/repo/packages/studio-shared/src";
  const registry = shared + "/extension-registry-view.ts";
  const values = shared + "/screen-navigation-values.ts";
  const metadata = shared + "/metadata.ts";
  const modules: Record<string, string> = {
    [entry]: `import { catalog } from "${catalog}"; console.log(catalog);`,
    [catalog]: `import { Registry } from "${metadata}"; export const catalog = new Registry();`,
    [metadata]: `import { Base } from "${registry}";
      import { sections } from "${values}";
      export class Registry extends Base { static keys = Object.values(sections); }`,
    [registry]: "export class Base {}",
    [values]: 'export const sections = ["operation"];',
  };
  const result = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [
      {
        name: "hosted-catalog",
        enforce: "pre",
        resolveId: (id) => (id in modules ? id : null),
        load: (id) => modules[id],
      },
    ],
    build: {
      write: false,
      rollupOptions: {
        input: entry,
        output: { codeSplitting: saviaCodeSplitting },
      },
    },
  });
  const chunks = [result]
    .flat()
    .flatMap((r) => r.output)
    .filter((chunk) => chunk.type === "chunk");
  const session = chunks.find((chunk) => chunk.moduleIds.includes(registry));
  expect(session?.moduleIds).toContain(values);
  expect(session?.moduleIds).not.toContain(catalog);
  expect(session?.imports).toEqual([]);
});

it("keeps the early session independent of UI and separates meeting logos from the lookup catalog", () => {
  expect(
    adminModuleChunk("/repo/packages/studio-shared/src/plugin-screens.ts"),
  ).toBe("tenant-host");
  expect(
    adminModuleChunk(
      "/repo/packages/studio-shared/src/plugin-locale-react.tsx",
    ),
  ).toBe("ui-base");
  expect(
    saviaManualChunk("/repo/node_modules/ra-core/dist/i18n/useTranslate.js"),
  ).toBe("ui-base");
  for (const logo of ["google-calendar", "microsoft-teams", "zoom"]) {
    const file = "/repo/node_modules/@thesvg/react/dist/" + logo + ".js";
    expect(saviaManualChunk(file)).toBe("meeting-icons");
    expect(saviaManualChunk(file + "?savia-configurable-icon")).toBeUndefined();
  }
});
