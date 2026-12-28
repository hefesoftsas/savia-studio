import { dependencies, tests } from "virtual:savia-workspace-modules";
import * as z from "zod/mini";

const coordinates = z.object({
  id: z.string().check(z.regex(/^custom\.[a-z][a-z0-9-]*$/)),
  version: z.string().check(z.regex(/^\d+\.\d+\.\d+$/)),
});
const schema = z.extend(coordinates, {
  apiVersion: z.literal(1),
  imports: z.array(z.string()),
  assets: z.array(
    z.object({
      name: z.enum(["screen.js", "screen.css"]),
      sha256: z.string().check(z.regex(/^[a-f0-9]{64}$/)),
    }),
  ),
});
type Coordinates = z.infer<typeof coordinates>;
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

async function loadDependency(name: string) {
  if (!Object.hasOwn(dependencies, name))
    throw new Error("Unsupported workspace module import");
  try {
    return await dependencies[name]();
  } catch (error) {
    if (name !== "@/features/office/office-api" || !officeRetry) throw error;
    return officeRetry();
  }
}

async function instantiate(base: string, { id, version }: Coordinates) {
  const local = await tests[base]?.();
  const descriptor =
    local?.manifest ??
    (await fetch(base + "manifest.json", {
      redirect: "error",
      credentials: "same-origin",
    }).then((response) => {
      if (!response.ok) throw new Error("Workspace module release unavailable");
      return response.json();
    }));
  const manifest = schema.parse(descriptor);
  const script = manifest.assets.find((f) => f.name === "screen.js");
  if (manifest.id !== id || manifest.version !== version || !script)
    throw new Error("Invalid workspace module release");
  // Validate the entire list before starting any imports or asset requests.
  const names = [...new Set(manifest.imports)];
  if (names.some((name) => !Object.hasOwn(dependencies, name)))
    throw new Error("Unsupported workspace module import");
  const imports = new Map<string, unknown>();
  const css = manifest.assets.find((f) => f.name === "screen.css");
  const style =
    css && !local ? stylesheet(base + css.name, css.sha256) : undefined;
  try {
    // The verified script exports a factory. It does not instantiate the
    // workspace until all host contexts and the stylesheet are ready.
    const [entry] = await Promise.all([
      local ?? loadScript(base + script.name, script.sha256),
      Promise.all(
        names.map(async (name) => {
          imports.set(name, await loadDependency(name));
        }),
      ),
      style?.ready,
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
export function loadWorkspaceModule(release: Coordinates): Promise<Components> {
  const { id, version } = coordinates.parse(release);
  const base = "/workspace-modules/" + id + "/" + version + "/";
  if (!loaded.has(base))
    loaded.set(
      base,
      instantiate(base, { id, version }).catch((error) => {
        loaded.delete(base);
        throw error;
      }),
    );
  return loaded.get(base)!;
}
