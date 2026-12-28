import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import {
  flowsDashboardScript,
  insertPrivateHints,
  privateStartup,
  routeHints,
  prioritizeSession,
  prioritizeStudioCatalog,
} from "./early-session";

function chunk(fileName: string, source: string, imports: string[] = []) {
  return {
    type: "chunk",
    fileName,
    facadeModuleId: "/project/src/" + source,
    imports,
  };
}

it("preloads the private shell without evaluating routes or repeating the initial graph", () => {
  const bundle = {
    "refresh.js": chunk("refresh.js", "auth/initial-refresh.ts", ["auth.js"]),
    "auth.js": chunk("auth.js", "auth/session.ts", ["shared.js"]),
    "main.js": {
      ...chunk("main.js", "index.html", ["shared.js", "react.js"]),
      moduleIds: ["/project/src/main.tsx"],
      viteMetadata: { importedCss: new Set(["main.css"]) },
    },
    "react.js": chunk("react.js", "react.ts"),
    "shared.js": chunk("shared.js", "shared.ts"),
    "shell.js": {
      ...chunk("shell.js", "app.tsx", [
        "react.js",
        "auth.js",
        "sidebar.js",
        "sidebar.js",
      ]),
      dynamicImports: ["editor.js"],
      viteMetadata: { importedCss: new Set(["main.css", "shell.css"]) },
    },
    "sidebar.js": chunk("sidebar.js", "sidebar.tsx", ["shell.js", "tools.js"]),
    "tools.js": {
      ...chunk("tools.js", "tools.ts"),
      viteMetadata: { importedCss: new Set(["shell.css", "tools.css"]) },
    },
    "office.js": chunk(
      "office.js",
      "features/office-suite/office-suite-page.tsx",
      ["shell.js", "common.js"],
    ),
    "pages.js": {
      ...chunk("pages.js", "features/pages/pages-page.tsx", [
        "common.js",
        "main.js",
      ]),
      dynamicImports: ["editor.js"],
    },
    "storage.js": chunk(
      "storage.js",
      "node_modules/dexie/import-wrapper-prod.mjs",
    ),
    "studio.js": {
      ...chunk("studio.js", "features/studio/studio-page.tsx", ["shell.js"]),
      dynamicImports: ["editor.js"],
      viteMetadata: { importedCss: new Set(["studio.css"]) },
    },
    "flows.js": chunk("flows.js", "features/savia-flows/savia-flows-page.tsx"),
    "request.js": chunk(
      "request.js",
      "features/savia-request/savia-request-page.tsx",
      ["common.js"],
    ),
    "workspace.js": chunk(
      "workspace.js",
      "features/savia-request/savia-request-workspace.tsx",
      ["common.js", "shell.js"],
    ),
    "common.js": chunk("common.js", "common.ts"),
    "editor.js": {
      ...chunk("editor.js", "editor.tsx"),
      viteMetadata: { importedCss: new Set(["editor.css"]) },
    },
  };
  const {
    "pages.js": standalonePages,
    "office.js": standaloneOffice,
    ...modular
  } = bundle;
  expect(standalonePages).toBeDefined();
  expect(standaloneOffice).toBeDefined();
  expect(privateStartup(modular).routes).not.toHaveProperty("#/office-suite");
  expect(privateStartup(modular).routes).not.toHaveProperty("#/pages");
  expect(privateStartup(bundle)).toEqual({
    refresh: "refresh.js",
    studioStorage: "storage.js",
    routes: {
      "#/office-suite": ["office.js", "common.js"],
      "#/pages": ["pages.js", "common.js"],
      "#/studio": ["studio.js", "studio.css"],
      "#/savia-flows": ["flows.js"],
      "#/savia-request": ["request.js", "common.js", "workspace.js"],
    },
    session: ["auth.js", "shared.js"],
    shell: ["shell.js", "sidebar.js", "tools.js", "shell.css", "tools.css"],
  });
  const scheduled = privateStartup({
    ...bundle,
    "shell.js": { ...bundle["shell.js"], code: "a".repeat(5000) },
    "sidebar.js": { ...bundle["sidebar.js"], code: "b".repeat(2049) },
    "tools.js": { ...bundle["tools.js"], code: "c".repeat(2048) },
  });
  expect(scheduled).toEqual({
    ...privateStartup(bundle),
    shell: ["shell.js", "tools.js", "sidebar.js", "shell.css", "tools.css"],
  });
});

it("fails the build when the private home entry cannot be resolved", () => {
  expect(() => privateStartup({})).toThrow("Missing startup module");
});

it("lowers only Vite module hints, leaving the entry, styles and explicit priorities alone", () => {
  const hint =
    '<link rel="modulepreload" crossorigin href="/assets/ui-base.js">';
  const explicit =
    '<link rel="modulepreload" fetchpriority="high" crossorigin href="/assets/critical.js">';
  const rest =
    '<script type="module" crossorigin src="/assets/main.js"></script><link rel="stylesheet" crossorigin href="/assets/app.css">';
  const actual = prioritizeSession(hint + explicit + rest + hint);
  const low = hint.replace("crossorigin", 'fetchpriority="low" crossorigin');
  expect(actual).toBe(low + explicit + rest + low);
  expect(prioritizeSession(actual)).toBe(actual);
});

it("lets Studio data requests overtake bulk script hints without delaying styles", () => {
  const source = prioritizeStudioCatalog('if (!isCss) link.as = "script";');
  function hint(
    entry: string,
    hash = "#/studio?tenantId=18",
    isCss = false,
    pathname = "/",
  ) {
    const link = {};
    runInNewContext(source, {
      deps: ["assets/" + entry],
      location: { pathname, hash },
      link,
      isCss,
    });
    return link;
  }
  for (const entry of [
    "records-s_1-A.js",
    "workspace-runtime-b2.js",
    "app-hash.js",
  ]) {
    expect(hint(entry)).toEqual({ as: "script", fetchPriority: "low" });
    expect(hint(entry, "#/studio", true)).toEqual({});
    expect(hint(entry, "#/studio", false, "/public/pages/example")).toEqual({
      as: "script",
    });
    expect(hint(entry, "#/studio-tools")).toEqual({ as: "script" });
    expect(hint(entry, "#/pages")).toEqual({ as: "script" });
  }
  expect(hint("editor-123.js")).toEqual({ as: "script" });
  expect(() => prioritizeStudioCatalog("")).toThrow(/Vite/);
});

it("only selects the emitted dashboard module from a bundled Flows document", () => {
  const file = "flows-ui/assets/index-a1B2_3-4.js";
  const entry = (url: string) => ({
    "flows-ui/index.html": {
      type: "asset",
      fileName: "flows-ui/index.html",
      source: new TextEncoder().encode(
        `<script type="module" crossorigin src="${url}"></script>`,
      ),
    },
  });
  const asset = { type: "asset", fileName: file };
  expect(flowsDashboardScript({})).toBeUndefined();
  expect(flowsDashboardScript(entry("/" + file))).toBeUndefined();
  expect(flowsDashboardScript({ ...entry("/" + file), [file]: asset })).toBe(
    file,
  );
  for (const url of [
    "https://external.invalid/" + file,
    "/flows-ui/assets/index.js",
    "/flows-ui/assets/editor-a1B2_3-4.js",
    "/" + file + "?private=1",
  ]) {
    expect(
      flowsDashboardScript({ ...entry(url), [url.slice(1)]: asset }),
    ).toBeUndefined();
  }
});

it("hints only the requested workspace after the identity response", () => {
  const script = routeHints(
    {
      "#/office-suite": ["office.js", "office.css"],
      "#/pages": ["pages.js"],
      "#/studio": ["studio.js"],
      "#/savia-flows": ["flows.js"],
      "#/savia-request": ["request.js", "workspace.js"],
    },
    "storage.js",
    "flows-ui/assets/index-a1B2_3-4.js",
  );
  function run(
    hash: string,
    connection = {},
    pathname = "/",
    next = hash,
    online = true,
  ) {
    const location = { pathname, hash };
    const links: unknown[] = [];
    const window = new EventTarget();
    runInNewContext(script, {
      URLSearchParams,
      window,
      location,
      navigator: { connection, onLine: online },
      document: {
        createElement: () => ({}),
        querySelector: () => null,
        head: { append: (link: unknown) => links.push(link) },
      },
    });
    expect(links).toEqual([]);
    location.hash = next;
    window.dispatchEvent(new Event("savia:startup-identity-response"));
    window.dispatchEvent(new Event("savia:startup-identity-response"));
    return links;
  }
  const scriptLink = {
    rel: "modulepreload",
    crossOrigin: "",
    fetchPriority: "low",
  };
  expect(run("#/office-suite?view=home")).toEqual([
    { ...scriptLink, href: "/office.js" },
    { ...scriptLink, rel: "preload", as: "style", href: "/office.css" },
  ]);
  expect(run("#/pages")).toEqual([{ ...scriptLink, href: "/pages.js" }]);
  const list = "#/studio?tenantId=18&object=contacts";
  const studio = { ...scriptLink, href: "/studio.js" };
  const storage = { ...scriptLink, href: "/storage.js" };
  expect(run(list)).toEqual([studio, storage]);
  expect(run(list + "&view=records")).toEqual([studio, storage]);
  for (const hash of [
    "#/studio",
    "#/studio?object=contacts",
    "#/studio?tenantId=0&object=contacts",
    list + "&record=42",
    list + "&view=designer",
  ]) {
    expect(run(hash)).toEqual([studio]);
  }
  expect(run(list, {}, "/", list + "&record=42")).toEqual([]);
  expect(run(list, {}, "/", list, false)).toEqual([]);
  const flows = "#/savia-flows?tenantId=18";
  const host = { ...scriptLink, href: "/flows.js" };
  expect(run(flows)).toEqual([
    host,
    { ...scriptLink, href: "/flows-ui/assets/index-a1B2_3-4.js" },
  ]);
  for (const hash of [
    "#/savia-flows",
    "#/savia-flows?tenantId=0",
    "#/savia-flows?tenantId=invalid",
  ])
    expect(run(hash)).toEqual([host]);
  expect(run(flows, {}, "/", "#/pages")).toEqual([]);
  expect(run(flows, {}, "/", flows, false)).toEqual([]);
  expect(run("#/savia-request")).toEqual([
    { ...scriptLink, href: "/request.js" },
    { ...scriptLink, href: "/workspace.js" },
  ]);
  for (const path of [
    "#/pages/document",
    "#/pages-save",
    "#/studio-tools",
    "#/savia-request/docs",
    "#/savia-flows/editor",
    "#/office-suite-admin",
  ])
    expect(run(path)).toEqual([]);
  expect(run("#/pages", {}, "/public")).toEqual([]);
  expect(run("#/pages", {}, "/", "#/office-suite")).toEqual([]);
  expect(run("#/pages", {}, "/", "#/pages", false)).toEqual([]);
  for (const connection of [
    { saveData: true },
    { effectiveType: "2g" },
    { effectiveType: "slow-2g" },
  ]) {
    expect(run("#/pages", connection)).toEqual([]);
    expect(run(list, connection)).toEqual([]);
    expect(run(flows, connection)).toEqual([]);
  }
});

it("queues both private hints after metadata and before the blocking stylesheet", () => {
  const metadata =
    '<meta charset="UTF-8" /><meta name="viewport" content="width=device-width" />';
  const style = '<link rel="stylesheet" href="/assets/main.css">';
  const html = insertPrivateHints(metadata + style, ["app.js"], {
    "#/pages": ["pages.js"],
  });
  expect(html.startsWith(metadata)).toBe(true);
  expect(html.endsWith(style)).toBe(true);
  expect(html).toContain('"/app.js"');
  expect(html).toContain('"/pages.js"');
  expect(() => insertPrivateHints(style, [], {})).toThrow(/viewport/);
});

function startShellPreloads(pathname = "/", onLine = true) {
  const bundle = {
    "app.js": { ...chunk("app.js", "app.tsx"), code: "abc" },
    "shared.js": { ...chunk("shared.js", "shared.ts"), code: "é" },
    "app.css": {
      type: "asset",
      fileName: "app.css",
      source: new Uint8Array(5),
    },
  };
  const html = insertPrivateHints(
    '<meta name="viewport">',
    Object.keys(bundle),
    { "#/studio": ["optional.js"] },
    undefined,
    undefined,
    bundle,
  );
  const page = new DOMParser().parseFromString(html, "text/html");
  runInNewContext(page.scripts[0].text, {
    document: page,
    location: { pathname },
    navigator: { onLine },
  });
  return { page, links: Array.from(page.querySelectorAll("link")) };
}

it("reports only completed shell bytes and resumes across the React handoff", () => {
  const { page, links } = startShellPreloads();
  expect(links.map((link) => link.getAttribute("href"))).toEqual([
    "/app.js",
    "/shared.js",
    "/app.css",
  ]);
  // A cache hit can finish before the parser reaches the initial splash.
  links[1].dispatchEvent(new Event("load"));
  page.body.innerHTML = "<p data-savia-startup></p>";
  page.dispatchEvent(new Event("readystatechange"));
  const first = page.querySelector("p")!;
  expect(first.getAttribute("aria-valuenow")).toBe("20");
  expect(first.style.getPropertyValue("--savia-progress")).toBe("20%");

  page.body.innerHTML = "<p data-savia-startup></p>";
  page.dispatchEvent(new Event("savia:boot-mounted"));
  const next = page.querySelector("p")!;
  expect(next.getAttribute("aria-valuenow")).toBe("20");
  links[2].dispatchEvent(new Event("load"));
  expect(next.getAttribute("aria-valuenow")).toBe("70");
  links[0].dispatchEvent(new Event("load"));
  expect(next.hasAttribute("aria-valuenow")).toBe(false);
  expect(next.style.getPropertyValue("--savia-progress")).toBe("");
});

it("drops the estimate on a failed preload and ignores late results", () => {
  const { page, links } = startShellPreloads();
  page.body.innerHTML = "<p data-savia-startup></p>";
  const bar = page.querySelector("p")!;
  links[0].dispatchEvent(new Event("load"));
  expect(bar.getAttribute("aria-valuenow")).toBe("30");
  links[1].dispatchEvent(new Event("error"));
  links[2].dispatchEvent(new Event("load"));
  expect(bar.hasAttribute("aria-valuenow")).toBe(false);
  expect(bar.style.getPropertyValue("--savia-progress")).toBe("");
  expect(startShellPreloads("/install").links).toHaveLength(0);
  expect(startShellPreloads("/", false).links).toHaveLength(0);
});

it("limits speculative requests without changing dependency order", () => {
  const files = Array.from({ length: 40 }, (_, i) => "asset-" + i + ".js");
  const hints = routeHints({
    "#/studio": files,
    "#/savia-flows": files,
    "#/savia-request": files,
  });
  const routes = JSON.parse(hints.match(/const routes = (\{.*\});/)![1]);
  expect(routes["#/studio"]).toEqual(
    files.slice(0, 5).map((file) => "/" + file),
  );
  expect(routes["#/savia-flows"]).toEqual(["/asset-0.js", "/asset-1.js"]);
  expect(routes["#/savia-request"]).toEqual(
    files.slice(0, 13).map((file) => "/" + file),
  );
});

it("keeps the Studio stylesheet in the first five hints before list icons", () => {
  const files = [
    "studio.js",
    "assets/list-icons-aBcDeFgH.js",
    "popover.js",
    "labels.js",
    "controls.js",
    "studio.css",
  ];
  const hints = routeHints({ "#/studio": files });
  const routes = JSON.parse(hints.match(/const routes = (\{.*\});/)![1]);
  expect(routes["#/studio"]).toEqual([
    "/studio.js",
    "/popover.js",
    "/labels.js",
    "/controls.js",
    "/studio.css",
  ]);
  expect(files[1]).toBe("assets/list-icons-aBcDeFgH.js");
});
