import type { Plugin } from "vite";

type Entry = {
  type: string;
  fileName: string;
  code?: string;
  source?: string | Uint8Array;
  facadeModuleId?: string | null;
  imports?: readonly string[];
  moduleIds?: readonly string[];
  viteMetadata?: { importedCss: ReadonlySet<string> };
};

// Only the fingerprinted entry from the embedded build is eligible.
// Dynamic editor modules, external URLs and disabled builds stay out.
export function flowsDashboardScript(bundle: Record<string, Entry>) {
  const html = bundle["flows-ui/index.html"]?.source;
  if (!html) return;
  const source =
    typeof html === "string" ? html : new TextDecoder().decode(html);
  const file = source.match(
    /<script type="module" crossorigin src="\/(flows-ui\/assets\/index-[\w-]{8}\.js)"><\/script>/,
  )?.[1];
  if (file && bundle[file]?.type === "asset") return file;
}

// Keep the static private shell separate from optional direct-link hints.
export function privateStartup(bundle: Record<string, Entry>) {
  const entries = Object.values(bundle);
  function lookup(suffix: string) {
    return entries.find(
      (item) =>
        item.type === "chunk" &&
        (item.facadeModuleId?.endsWith(suffix) ||
          item.moduleIds?.some((id) => id.endsWith(suffix))),
    );
  }
  function find(suffix: string) {
    const entry = lookup(suffix);
    if (!entry) throw new Error("Missing startup module " + suffix);
    return entry.fileName;
  }
  const visited = new Set<string>();
  const styles = new Set<string>();
  function visit(name: string) {
    const item = bundle[name];
    if (item?.type !== "chunk" || visited.has(name)) return;
    visited.add(name);
    item.viteMetadata?.importedCss.forEach((css) => styles.add(css));
    item.imports?.forEach(visit);
  }
  const refresh = find("/src/auth/initial-refresh.ts");
  visit(refresh);
  const session = [...visited].filter((name) => name !== refresh);
  visit(find("/src/main.tsx"));
  const boot = new Set([...visited, ...styles]);
  const app = find("/src/app.tsx");
  visit(app);
  const shell = [...visited, ...styles].filter((name) => !boot.has(name));
  // Start the app, then let small private scripts free HTTP/1 connections
  // for the refresh POST. Keep all hints low priority and in graph order
  // within each group. CSS stays last and Vite still owns evaluation.
  const early = (name: string) => {
    const chunk = bundle[name];
    return (
      name === app ||
      (chunk?.type === "chunk" &&
        chunk.code !== undefined &&
        chunk.code.length <= 2048)
    );
  };
  shell.sort((a, b) => Number(early(b)) - Number(early(a)));
  const base = new Set([...visited, ...styles]);
  function route(...suffixes: string[]) {
    visited.clear();
    styles.clear();
    for (const suffix of suffixes) visit(find(suffix));
    return [...visited, ...styles].filter((name) => !base.has(name));
  }
  return {
    refresh,
    flowsScript: flowsDashboardScript(bundle),
    studioStorage: find("/node_modules/dexie/import-wrapper-prod.mjs"),
    session,
    shell,
    routes: {
      // Workspace releases resolve their version after authentication.
      // Only standalone entries can have static direct-link hints.
      ...(!lookup("virtual:savia-workspace-modules") &&
      lookup("/src/features/office-suite/office-suite-page.tsx")
        ? {
            "#/office-suite": route(
              "/src/features/office-suite/office-suite-page.tsx",
            ),
          }
        : {}),
      ...(!lookup("virtual:savia-workspace-modules") &&
      lookup("/src/features/pages/pages-page.tsx")
        ? { "#/pages": route("/src/features/pages/pages-page.tsx") }
        : {}),
      "#/studio": route("/src/features/studio/studio-page.tsx"),
      "#/savia-flows": route("/src/features/savia-flows/savia-flows-page.tsx"),
      "#/savia-request": route(
        "/src/features/savia-request/savia-request-page.tsx",
        "/src/features/savia-request/savia-request-workspace.tsx",
      ),
    },
  };
}

// Preload only the bytes. Vite applies the styles when it imports the app.
// Default-priority shell preloads can occupy every HTTP/1 connection
// while the session request waits. Leave the refresh graph at normal priority.
function preloadSession(files: string[], refresh: string) {
  const urls = JSON.stringify(files.map((name) => "/" + name));
  return `if (location.pathname === "/" && navigator.onLine !== false) {
  for (const href of ${urls}) {
    const link = document.createElement("link");
    link.rel = "modulepreload";
    link.crossOrigin = "";
    link.href = href;
    document.head.append(link);
  }
  import(${JSON.stringify("/" + refresh)}).catch(() => {});
}`;
}

// Only the private shell has a known, bounded set of assets. Use the
// existing load events, including cache hits, without fetching anything twice.
function preloadShell(files: string[], bundle?: Record<string, Entry>) {
  if (!files.length) return "";
  const hints = files.map((name) => {
    const file = bundle?.[name];
    const body = file?.code ?? file?.source;
    const size =
      typeof body === "string" ? Buffer.byteLength(body) : body?.byteLength;
    return ["/" + name, size || 1] as const;
  });
  const total = hints.reduce((sum, [, size]) => sum + size, 0);
  return `if (location.pathname === "/" && navigator.onLine !== false) {
  const total = ${total};
  let ready = 0;
  let finished = false;
  const paint = () => {
    const bar = document.querySelector("[data-savia-startup]");
    if (!bar) return;
    if (finished) {
      bar.removeAttribute("aria-valuenow");
      bar.style.removeProperty("--savia-progress");
    } else if (ready) {
      const percent = Math.floor(ready * 100 / total);
      bar.setAttribute("aria-valuenow", String(percent));
      bar.style.setProperty("--savia-progress", percent + "%");
    }
  };
  const report = (size) => {
    if (finished) return;
    ready += size;
    finished = !size || ready === total;
    paint();
    if (finished) document.removeEventListener("savia:boot-mounted", paint);
  };
  document.addEventListener("readystatechange", paint, { once: true });
  document.addEventListener("savia:boot-mounted", paint);
  for (const [href, size] of ${JSON.stringify(hints)}) {
    const link = document.createElement("link");
    if (href.endsWith(".css")) {
      link.rel = "preload";
      link.as = "style";
    } else {
      link.rel = "modulepreload";
    }
    link.crossOrigin = "";
    link.fetchPriority = "low";
    link.href = href;
    link.onload = () => report(size);
    link.onerror = () => report(0);
    document.head.append(link);
  }
}`;
}

// Fetch static bytes only. Never evaluate modules or read workspace data.
// Route guards still own mounting, and Vite can retry a failed hint.
export function routeHints(
  routes: Record<string, string[]>,
  studioStorage?: string,
  flowsScript?: string,
) {
  // Bound speculative requests. The route loader fetches the remaining
  // dependencies normally once access has been confirmed.
  const limits: Record<string, number> = {
    "#/studio": 5,
    "#/savia-flows": 2,
    "#/savia-request": 13,
  };
  const urls = Object.fromEntries(
    Object.entries(routes).map(([path, files]) => {
      const limit = limits[path] ?? files.length;
      // The shell no longer loads the list icons. Keep the Studio stylesheet
      // ahead of these icons when the direct link exceeds its hint budget.
      const priority =
        path === "#/studio" && files.length > limit
          ? [...files].sort(
              (a, b) =>
                Number(a.includes("/list-icons-")) -
                Number(b.includes("/list-icons-")),
            )
          : files;
      return [path, priority.slice(0, limit).map((name) => "/" + name)];
    }),
  );
  return `if (location.pathname === "/" && navigator.onLine !== false) {
  const requested = location.hash;
  const path = requested.split("?", 1)[0];
  const routes = ${JSON.stringify(urls)};
  const files = routes[path];
  if (files) window.addEventListener("savia:startup-identity-response", () => {
    const connection = navigator.connection;
    if (location.pathname !== "/" || location.hash !== requested ||
        navigator.onLine === false || connection?.saveData ||
        ["2g", "slow-2g"].includes(connection?.effectiveType)) return;
    // Give the database library a head start, leaving the replica and
    // engine imports to the authorized route. No database is opened here.
    const storage = ${JSON.stringify(studioStorage ? "/" + studioStorage : null)};
    if (storage && path === "#/studio") {
      const params = new URLSearchParams(requested.slice(path.length));
      if (params.get("object") && !params.has("record") &&
          (params.get("view") ?? "records") === "records" &&
          /^[1-9][0-9]*$/.test(params.get("tenantId") ?? "")) files.push(storage);
    }
    const dashboard = ${JSON.stringify(flowsScript ? "/" + flowsScript : null)};
    if (dashboard && path === "#/savia-flows" &&
        /^[1-9][0-9]*$/.test(new URLSearchParams(requested.slice(path.length)).get("tenantId") ?? "")) {
      files.push(dashboard);
    }
    for (const href of files) {
      if (document.querySelector('link[href="' + href + '"]')) continue;
      const link = document.createElement("link");
      link.rel = href.endsWith(".css") ? "preload" : "modulepreload";
      if (link.rel === "preload") link.as = "style";
      link.crossOrigin = "";
      link.fetchPriority = "low";
      link.href = href;
      document.head.append(link);
    }
  }, { once: true });
}`;
}

// Parser-discovered hints can occupy all HTTP/1 connections before the
// private session import runs. Leave the actual module and CSS at their
// default priority, including on public pages that never import the session.
export function prioritizeSession(html: string) {
  return html.replaceAll(
    '<link rel="modulepreload" crossorigin href="/assets/',
    '<link rel="modulepreload" fetchpriority="low" crossorigin href="/assets/',
  );
}

// Studio's engine, records and replica imports can enqueue dozens of
// module hints while the authenticated catalog is still opening IndexedDB.
// Change only the hints. Vite retains its normal CSS, CSP and error handling.
export function prioritizeStudioCatalog(code: string) {
  const script = 'if (!isCss) link.as = "script";';
  if (code.split(script).length !== 2)
    throw new Error(
      "Review Studio hint priority against Vite's preload helper",
    );
  return code.replace(
    script,
    `if (!isCss) {
    link.as = "script";
    if (location.pathname === "/" && /^#\\/studio(?:[?]|$)/.test(location.hash) &&
        /(?:^|\\/)(?:app|records|workspace-runtime)-[\\w-]+\\.js$/.test(deps[0])) {
      link.fetchPriority = "low";
    }
  }`,
  );
}

// A trailing inline script waits for blocking CSS. Insert these hints
// after the document metadata so the charset stays within the first KiB.
export function insertPrivateHints(
  html: string,
  shell: string[],
  routes: Record<string, string[]>,
  studioStorage?: string,
  flowsScript?: string,
  bundle?: Record<string, Entry>,
) {
  const viewport = /<meta\b[^>]*\bname="viewport"[^>]*>/;
  if (!viewport.test(html)) throw new Error("Missing Admin viewport metadata");
  return html.replace(viewport, (tag) =>
    [
      tag,
      "<script>" + preloadShell(shell, bundle) + "</script>",
      "<script>" + routeHints(routes, studioStorage, flowsScript) + "</script>",
    ].join("\n    "),
  );
}

export function earlySessionPlugin(): Plugin {
  return {
    name: "savia-early-session",
    apply: "build",
    transform(code, id) {
      if (id !== "\0vite/preload-helper.js") return;
      return { code: prioritizeStudioCatalog(code), map: null };
    },
    transformIndexHtml: {
      order: "post",
      handler(html, { bundle, path }) {
        if (path !== "/index.html" || !bundle) return;
        const { refresh, session, shell, routes, studioStorage, flowsScript } =
          privateStartup(bundle);
        return {
          html: insertPrivateHints(
            prioritizeSession(html),
            shell,
            routes,
            studioStorage,
            flowsScript,
            bundle,
          ),
          tags: [
            {
              tag: "script",
              injectTo: "head-prepend",
              children: preloadSession(session, refresh),
            },
          ],
        };
      },
    },
  };
}
