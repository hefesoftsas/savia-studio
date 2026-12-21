import { dependencies, tests } from "virtual:savia-workspace-modules";
import { z } from "zod";

const coordinates = z.object({
  id: z.string().regex(/^custom\.[a-z][a-z0-9-]*$/),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
});
const schema = coordinates.extend({
  apiVersion: z.literal(1),
  imports: z.array(z.string()),
  assets: z.array(
    z.object({
      name: z.enum(["screen.js", "screen.css"]),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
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
  return new Promise<void>((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = url;
    link.integrity = integrity(hash);
    link.onload = () => resolve();
    link.onerror = () => {
      link.remove();
      reject(new Error("Could not load workspace module stylesheet"));
    };
    document.head.append(link);
  });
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
  const imports = new Map<string, unknown>();
  await Promise.all(
    manifest.imports.map(async (name) => {
      imports.set(name, await loadDependency(name));
    }),
  );
  const css = manifest.assets.find((f) => f.name === "screen.css");
  const [entry] = await Promise.all([
    local ?? loadScript(base + script.name, script.sha256),
    css && !local ? stylesheet(base + css.name, css.sha256) : undefined,
  ]);
  return entry.createModule((name: string) => {
    if (!imports.has(name))
      throw new Error("Undeclared workspace module dependency");
    return imports.get(name);
  });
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
