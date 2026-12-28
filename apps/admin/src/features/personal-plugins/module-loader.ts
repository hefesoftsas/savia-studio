import { bundled, dependencies, tests } from "virtual:savia-workspace-modules";
type Coordinates = { id: string; version: string };
type Asset = { name: "screen.js" | "screen.css"; sha256: string };
type Manifest = Coordinates & {
  apiVersion: 1;
  imports: string[];
  assets: Asset[];
};

function validCoordinates(value: Coordinates) {
  return (
    typeof value?.id === "string" &&
    /^custom\.[a-z][a-z0-9-]*$/.test(value.id) &&
    typeof value.version === "string" &&
    /^\d+\.\d+\.\d+$/.test(value.version)
  );
}

function validateManifest(
  value: unknown,
  expected: Coordinates,
): asserts value is Manifest {
  const manifest = value as Partial<Manifest> | null;
  if (
    manifest?.apiVersion !== 1 ||
    manifest.id !== expected.id ||
    manifest.version !== expected.version ||
    !Array.isArray(manifest.imports) ||
    new Set(manifest.imports).size !== manifest.imports.length ||
    !Array.isArray(manifest.assets) ||
    !manifest.assets.every(
      (asset) =>
        (asset?.name === "screen.js" || asset?.name === "screen.css") &&
        typeof asset.sha256 === "string" &&
        /^[a-f0-9]{64}$/.test(asset.sha256),
    ) ||
    !manifest.assets.some((asset) => asset.name === "screen.js") ||
    new Set(manifest.assets.map((asset) => asset.name)).size !==
      manifest.assets.length
  )
    throw new Error("Invalid workspace module release");
  for (const name of manifest.imports) {
    if (typeof name !== "string" || !Object.hasOwn(dependencies, name))
      throw new Error("Unsupported workspace module import");
  }
}
type Components = Record<string, unknown>;
const loaded = new Map<string, Promise<Components>>();
function integrity(hash: string) {
  return (
    "sha256-" +
    btoa(
      String.fromCharCode(
        ...hash.match(/../g)!.map((pair) => parseInt(pair, 16)),
      ),
    )
  );
}
// Load the complete, self-contained ESM with SRI before requesting its exports.
// The subsequent import resolves the same entry in the document's module map.
async function loadScript(url: string, hash: string) {
  await new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.type = "module";
    script.integrity = integrity(hash);
    script.src = url;
    script.onload = () => {
      script.remove();
      resolve();
    };
    script.onerror = () => {
      script.remove();
      reject(new Error("Could not load workspace module script"));
    };
    document.head.append(script);
  });
  return import(/* @vite-ignore */ url);
}
function stylesheet(url: string, hash: string) {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = url;
  link.integrity = integrity(hash);
  const ready = new Promise<void>((resolve, reject) => {
    link.onload = () => resolve();
    link.onerror = () => {
      link.remove();
      reject(new Error("Could not load workspace module stylesheet"));
    };
    document.head.append(link);
  });
  return { ready, remove: () => link.remove() };
}
// Browsers retain a rejected dynamic import for the lifetime of the page.
// Retry this stateless Office helper once under a distinct, fixed URL.
// Never duplicate shared React, authentication or application contexts.
const officeRetry = import.meta.glob("../office/office-api.ts", {
  query: "?office-retry",
})["../office/office-api.ts"];

// Pages shares change notifications between the sidebar, list and editor.
// Retry the requested first-party entry once, keeping the same imported stores
// and contexts instead of mixing a standalone instance with a native sidebar.
const pageEntries = import.meta.glob<Components>(
  [
    "../pages/pages-page.tsx",
    "../pages/pages-sidebar.tsx",
    "../pages/save-link-page.tsx",
  ],
  { query: "?pages-retry" },
);
function retryPages(slot: string) {
  if (slot === "PagesPage") return pageEntries["../pages/pages-page.tsx"];
  if (slot === "PagesSidebar") return pageEntries["../pages/pages-sidebar.tsx"];
  if (slot === "SaveLinkPage") return pageEntries["../pages/save-link-page.tsx"];
}

async function loadDependency(name: string) {
  try {
    return await dependencies[name]();
  } catch (error) {
    if (name !== "@/features/office/office-api" || !officeRetry) throw error;
    return officeRetry();
  }
}

// The sidebar and the page route share one validated descriptor. The ZIP
// factory must still run at most once for all slots in an external release.
type Release = Awaited<ReturnType<typeof resolveRelease>>;
const releases = new Map<string, Promise<Release>>();

async function resolveRelease(base: string, expected: Coordinates) {
  const local = await tests[base]?.();
  const descriptor =
    local?.manifest ??
    (await fetch(base + "manifest.json", {
      redirect: "error",
      credentials: "same-origin",
    }).then((response) => {
      if (!response.ok) throw new Error("Workspace module release unavailable");
      return response.json() as Promise<unknown>;
    }));
  validateManifest(descriptor, expected);
  return { descriptor, local };
}

async function instantiate(base: string, { descriptor, local }: Release) {
  const script = descriptor.assets.find((f) => f.name === "screen.js")!;
  const css = descriptor.assets.find((f) => f.name === "screen.css");
  const imports = new Map<string, unknown>();
  const style =
    css && !local ? stylesheet(base + css.name, css.sha256) : undefined;
  try {
    const [entry] = await Promise.all([
      local ?? loadScript(base + script.name, script.sha256),
      style?.ready,
      // Independently released screens use the same utility palette as the
      // deferred tools. The Office list uses only the core palette.
      !local && descriptor.id !== "custom.personal-office-suite"
        ? import("@/styles/feature-utilities.css")
        : undefined,
      ...descriptor.imports.map(async (name) => {
        imports.set(name, await loadDependency(name));
      }),
    ]);
    return entry.createModule((name: string) => {
      if (!imports.has(name))
        throw new Error("Undeclared workspace module dependency");
      return imports.get(name);
    });
  } catch (error) {
    // A failed dependency, script, or factory must not leave a stylesheet
    // attached when the release is retried.
    style?.remove();
    throw error;
  }
}
export function loadWorkspaceModule(
  release: Coordinates,
  slot?: string,
): Promise<Components> {
  if (!validCoordinates(release))
    throw new Error("Invalid workspace module coordinates");
  const { id, version } = release;
  const base = "/workspace-modules/" + id + "/" + version + "/";
  const key = slot ? base + "#" + slot : base;
  const existing = loaded.get(key);
  if (existing) return existing;
  const pending = releases.get(base) ?? resolveRelease(base, { id, version });
  releases.set(base, pending);
  const module = pending
    .then((approved) => {
      const signature = JSON.stringify([approved.descriptor, slot]);
      if (!approved.local && slot && Object.hasOwn(bundled, signature)) {
        const screen = bundled[signature]();
        // Browser module maps can retain a failed import until navigation.
        return screen.catch((error) => {
          if (!(error instanceof TypeError)) throw error;
          if (id === "custom.personal-office-suite")
            return loadWorkspaceModule({ id, version });
          const retry = id === "custom.personal-pages" && retryPages(slot);
          if (!retry) throw error;
          return retry();
        });
      }
      if (slot) return loadWorkspaceModule({ id, version });
      return instantiate(base, approved);
    })
    .catch((error) => {
      loaded.delete(key);
      if (releases.get(base) === pending) releases.delete(base);
      throw error;
    });
  loaded.set(key, module);
  return module;
}
