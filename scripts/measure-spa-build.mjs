import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync, brotliCompressSync, constants } from "node:zlib";

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(repository, "apps/admin/package.json"));
const { parse } = require("acorn");

// Admin can load feature styles in either order. A partial utility sheet
// containing .hidden will otherwise undo the sidebar's desktop breakpoints.
export async function checkResponsiveUtilities(outputDirectory, assets) {
  const directory = join(outputDirectory, "assets");
  const sheets = (assets ?? (await readdir(directory))).filter((file) =>
    file.endsWith(".css"),
  );
  const expected = ["main-", "feature-utilities-"];
  for (const prefix of expected) {
    if (!sheets.some((file) => file.startsWith(prefix)))
      throw new Error("Missing utility stylesheet for " + prefix);
  }
  for (const name of sheets) {
    const css = await readFile(join(directory, name), "utf8");
    // Third-party editor styles also use scoped .hidden selectors.
    const hidden = css.lastIndexOf(".hidden{display:none");
    if (
      !expected.some((prefix) => name.startsWith(prefix)) &&
      (hidden < 0 || !css.includes("@layer utilities{"))
    )
      continue;
    if (
      hidden < 0 ||
      css.lastIndexOf(".md\\:flex{display:flex") < hidden ||
      css.lastIndexOf(".md\\:block{display:block") < hidden
    )
      throw new Error("Responsive sidebar styles are incomplete in " + name);
  }
}

function walkAst(root, callback) {
  const queue = [root];
  while (queue.length) {
    const node = queue.pop();
    if (!node || typeof node !== "object") continue;
    if (node.type) callback(node);
    for (const child of Object.values(node)) {
      if (Array.isArray(child))
        queue.push(...child.filter((x) => x && typeof x === "object"));
      else if (child && typeof child === "object") queue.push(child);
    }
  }
}
function localImport(name, specifier) {
  return specifier.startsWith("/")
    ? specifier.slice(1)
    : join(dirname(name), specifier).replaceAll("\\", "/");
}

// Recover the concrete static import targets from the production registry.
// This follows Vite's preload wrapper, retaining the manifest and the full
// dependency closure, without guessing bundle names from component names.
export function workspaceImports(name, ast) {
  const imports = new Map();
  walkAst(ast, (node) => {
    if (
      node.type !== "Property" ||
      node.value?.type !== "ArrowFunctionExpression"
    )
      return;
    const key = node.key.value ?? node.key.name;
    walkAst(node.value, (child) => {
      if (child.type !== "ImportExpression") return;
      const source = child.source;
      const specifier =
        source.type === "TemplateLiteral" && !source.expressions.length
          ? source.quasis[0].value.cooked
          : source.value;
      if (typeof specifier === "string")
        imports.set(key, localImport(name, specifier));
    });
  });
  return imports;
}

export async function compiledWorkspaceEntries(root) {
  const entries = new Map();
  const assets = await readdir(join(root, "assets")).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  for (const file of assets.filter((file) =>
    /^workspace-registry-[\w-]{8}\.js$/.test(file),
  )) {
    const name = "assets/" + file;
    const ast = parse(await readFile(join(root, name), "utf8"), {
      ecmaVersion: "latest",
      sourceType: "module",
    });
    for (const [key, target] of workspaceImports(name, ast)) {
      if (typeof key !== "string" || !key.startsWith("[{")) continue;
      if (
        !/^assets\/[\w-]+\.js$/.test(target) ||
        !assets.includes(target.slice(7))
      )
        throw new Error("Missing compiled workspace entry");
      entries.set(key, "/" + target);
    }
  }
  return entries;
}

export async function measureSpaBuild(directory) {
  const root = resolve(directory);
  const files = new Map();
  async function walk(path) {
    const entries = await readdir(path, { withFileTypes: true });
    for (const entry of entries.sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    )) {
      const file = join(path, entry.name);
      if (entry.isDirectory()) await walk(file);
      else
        files.set(
          relative(root, file).replaceAll("\\", "/"),
          (await stat(file)).size,
        );
    }
  }
  await walk(root);
  const original = [...files].filter(([name]) => !/\.(?:gz|br)$/.test(name));
  const js = original.filter(
    ([name]) => name.startsWith("assets/") && name.endsWith(".js"),
  );
  async function htmlEntries(name) {
    const html = await readFile(join(root, name), "utf8");
    return [
      ...html.matchAll(
        /<(?:script|link)\b[^>]*(?:src|href)="([^"]+\.(?:js|css))"[^>]*>/g,
      ),
    ].map((match) => localImport(name, match[1]));
  }
  const initial = await htmlEntries("index.html");
  const flows = files.has("flows-ui/index.html")
    ? await htmlEntries("flows-ui/index.html")
    : undefined;
  const pick = (pattern) =>
    js
      .filter(([name]) => pattern.test(name))
      .sort((a, b) => b[1] - a[1])[0]?.[0];
  // The private application is lazily imported by bootstrap; include it for
  // authenticated startup. Optional navigation prefetch and SW population are
  // reported separately from this deterministic cold dependency payload.
  const privateApp = pick(/^assets\/app-[\w-]+\.js$/);
  const startupModules = [];
  const sharedImports = new Map();
  const releases = new Map();
  const pagesModules = [];
  const officeModules = [];
  // Previous immutable releases can be served alongside the default. A cold
  // navigation loads one version per screen, never every retained version.
  const currentReleases = new Map();
  for (const [name] of original) {
    const match = name.match(
      /^workspace-modules\/([^/]+)\/(\d+\.\d+\.\d+)\/manifest\.json$/,
    );
    if (!match) continue;
    const [, id, version] = match;
    const previous = currentReleases.get(id);
    if (
      !previous ||
      version.localeCompare(previous.version, "en", { numeric: true }) > 0
    )
      currentReleases.set(id, { version, name });
  }
  for (const { name } of currentReleases.values()) {
    const manifest = JSON.parse(await readFile(join(root, name), "utf8"));
    const officeRelease = name.includes("/custom.personal-office-suite/");
    const startup = manifest.access === "landing" || manifest.sidebar;
    if (!startup && !officeRelease) continue;
    // Resolve the exact descriptor against the production registry after
    // visiting the shell. Older hosts use the standalone, SRI-verified ZIP.
    const slots = [Object.values(manifest.routes ?? {})[0], manifest.sidebar]
      .filter(Boolean)
      .map((slot) => JSON.stringify([manifest, slot]));
    releases.set(name, { manifest, slots, startup, officeRelease });
    sharedImports.set(name, new Set([...manifest.imports, ...slots]));
  }
  const flowsHost = pick(/^assets\/savia-flows-page-[\w-]{8}\.js$/);
  const studioPage = pick(/^assets\/studio-page-[\w-]{8}\.js$/);
  const requestPage = pick(/^assets\/savia-request-page-[\w-]{8}\.js$/);
  const requestWorkspace = pick(
    /^assets\/savia-request-workspace-[\w-]{8}\.js$/,
  );
  const office = pick(/^assets\/office-suite-page-[\w-]{8}\.js$/);
  const pages = pick(/^assets\/pages-page-[\w-]{8}\.js$/);
  const myDay = pick(/^assets\/my-day-page-[\w-]+\.js$/);
  if (
    !privateApp ||
    (!myDay &&
      ![...releases.keys()].some((name) =>
        name.includes("custom.personal-my-day/"),
      ))
  )
    throw new Error("Missing private app or My Day entry");
  // Vite emits eight-character hashes. Both app entries (shell and
  // Studio engine) and the dynamically imported records grid matter.
  // Match the hash exactly to exclude app-store and app-window icons.
  const studioRoots = js
    .map(([name]) => name)
    .filter((name) =>
      /^assets\/(?:studio-page|workspace-runtime|app)-[\w-]{8}\.js$/.test(name),
    );
  const refresh = pick(/^assets\/initial-refresh-[\w-]{8}\.js$/);
  const privateEntries = [
    ...initial,
    privateApp,
    ...(refresh ? [refresh] : []),
  ];
  const cache = new Map();
  const preloads = new Map();
  const sharedEntries = new Map();
  async function dependencies(name) {
    if (cache.has(name)) return cache.get(name);
    const result = [];
    if (name.endsWith(".js")) {
      const code = await readFile(join(root, name), "utf8");
      const ast = parse(code, { ecmaVersion: "latest", sourceType: "module" });
      let preloadFiles;
      for (const node of ast.body) {
        if (node.type !== "VariableDeclaration") continue;
        for (const declaration of node.declarations) {
          if (declaration.id.name !== "__vite__mapDeps") continue;
          walkAst(declaration.init, (node) => {
            if (
              node.type === "ArrayExpression" &&
              node.elements.every((x) => typeof x?.value === "string")
            ) {
              preloadFiles = node.elements.map((x) =>
                x.value.replace(/^\//, ""),
              );
            }
          });
        }
      }
      // CSS for a lazy entry is encoded in Vite's preload wrapper rather than
      // a static ESM import. Include only wrappers for selected startup roots,
      // not every optional route enumerated in the same map.
      walkAst(ast, (node) => {
        if (node.type !== "CallExpression" || node.arguments.length < 2) return;
        const metadata = node.arguments[1];
        if (
          metadata?.type !== "CallExpression" ||
          metadata.callee?.name !== "__vite__mapDeps"
        )
          return;
        const indexes = metadata.arguments[0];
        if (!preloadFiles || indexes?.type !== "ArrayExpression")
          throw new Error(`Unsupported Vite preload metadata in ${name}`);
        const targets = [];
        walkAst(node.arguments[0], (child) => {
          if (child.type !== "ImportExpression") return;
          const source = child.source;
          const specifier =
            source?.type === "TemplateLiteral" &&
            source.expressions.length === 0
              ? source.quasis[0].value.cooked
              : source?.value;
          if (typeof specifier === "string")
            targets.push(localImport(name, specifier));
        });
        const assets = indexes.elements.map((index) => {
          const asset = preloadFiles[index?.value];
          if (!asset) throw new Error(`Invalid Vite preload index in ${name}`);
          return asset;
        });
        for (const target of targets)
          preloads.set(target, [
            ...new Set([...(preloads.get(target) ?? []), ...assets]),
          ]);
      });
      // Resolve only the host dependencies requested by the initial modules.
      if (sharedImports.size)
        for (const [key, target] of workspaceImports(name, ast))
          if ([...sharedImports.values()].some((imports) => imports.has(key)))
            sharedEntries.set(key, target);
      for (const node of ast.body) {
        if (
          node.type === "ImportDeclaration" ||
          ((node.type === "ExportNamedDeclaration" ||
            node.type === "ExportAllDeclaration") &&
            node.source)
        ) {
          const specifier = node.source.value;
          if (specifier.startsWith("."))
            result.push(join(dirname(name), specifier).replaceAll("\\", "/"));
          else if (specifier.startsWith("/")) result.push(specifier.slice(1));
        }
      }
    }
    cache.set(name, result);
    return result;
  }
  const assetSizes = new Map();
  async function measureAsset(name) {
    if (assetSizes.has(name)) return assetSizes.get(name);
    const data = await readFile(join(root, name));
    const sizes = {
      name,
      bytes: data.length,
      gzipBytes: gzipSync(data, { level: 6 }).length,
      brotliBytes: brotliCompressSync(data, {
        params: { [constants.BROTLI_PARAM_QUALITY]: 5 },
      }).length,
    };
    assetSizes.set(name, sizes);
    return sizes;
  }
  async function closure(entries) {
    const visited = new Set();
    async function visit(name) {
      if (visited.has(name)) return;
      if (!files.has(name)) throw new Error(`Missing dependency: ${name}`);
      visited.add(name);
      for (const dependency of await dependencies(name))
        await visit(dependency);
    }
    for (const entry of entries) await visit(entry);
    // Only selected workspace releases load their declared host imports.
    const hostEntries = new Set();
    for (const entry of entries) {
      for (const specifier of sharedImports.get(entry) ?? []) {
        const host = sharedEntries.get(specifier);
        if (host) hostEntries.add(host);
      }
    }
    for (const name of hostEntries) await visit(name);
    entries = [...entries, ...hostEntries];
    // Visiting parents discovers metadata for their lazy startup children.
    for (const entry of entries)
      for (const asset of preloads.get(entry) ?? []) await visit(asset);
    const assets = [];
    for (const name of [...visited].sort())
      assets.push(await measureAsset(name));
    return {
      requests: assets.length,
      bytes: assets.reduce((n, x) => n + x.bytes, 0),
      gzipBytes: assets.reduce((n, x) => n + x.gzipBytes, 0),
      brotliBytes: assets.reduce((n, x) => n + x.brotliBytes, 0),
      assets,
    };
  }
  // A deferred editor catalog can share the grid's records-* basename.
  // Discover which entry the shell preloads. Static imports of either file
  // are still followed normally. Count all candidates if metadata is absent.
  const privateShell = await closure(privateEntries);
  for (const [name, { manifest, slots, startup, officeRelease }] of releases) {
    const compiled = slots.map((key) => sharedEntries.get(key));
    const native = compiled.length > 0 && compiled.every(Boolean);
    const assets = native
      ? [name, ...compiled]
      : [
          name,
          ...manifest.assets.map((asset) => join(dirname(name), asset.name)),
        ];
    if (native) sharedImports.delete(name);
    else sharedImports.set(name, new Set(manifest.imports));
    if (startup) {
      if (native && manifest.sidebar && manifest.access !== "landing")
        startupModules.push(name, compiled.at(-1));
      else startupModules.push(...assets);
    }
    if (officeRelease) officeModules.push(...assets);
    if (name.includes("/custom.personal-pages/")) pagesModules.push(...assets);
  }
  // Check the union for private imports. A visitor only loads their own route.
  const publicEntries = js
    .map(([name]) => name)
    .filter((name) =>
      /^assets\/(?:registration-page|public-(?:booking-manage-page|booking-page|form-page|quote-page|page))-[\w-]{8}\.js$/.test(
        name,
      ),
    );
  const candidates = js
    .map(([name]) => name)
    .filter((name) => /^assets\/records-[\w-]{8}\.js$/.test(name));
  const grids = candidates.filter((name) => preloads.has(name));
  studioRoots.push(...(grids.length ? grids : candidates));
  return {
    method:
      "Production files; HTML JS/CSS plus static ESM closure and Vite preload assets for selected startup roots. Private shell adds the private application and the early refresh module. Request includes its page and workspace. Studio page excludes the lazy engine. Office, Pages home and authenticated My Day each include their own route. Studio records adds the local workspace runtime, Studio page, engine and records entries. Includes lazy entry CSS. Flows dashboard measures the separate iframe document without the Admin shell. Compression measured per file; excludes API, images, idle prefetch and service-worker population. Not a network timing or Web Vitals measurement.",
    installers: {
      files: original.filter(([name]) => name.startsWith("downloads/")).length,
      bytes: original
        .filter(([name]) => name.startsWith("downloads/"))
        .reduce((n, x) => n + x[1], 0),
    },
    originals: {
      files: original.length,
      bytes: original.reduce((n, x) => n + x[1], 0),
    },
    published: {
      files: files.size,
      bytes: [...files.values()].reduce((n, x) => n + x, 0),
    },
    sidecars: {
      files: files.size - original.length,
      bytes:
        [...files.values()].reduce((n, x) => n + x, 0) -
        original.reduce((n, x) => n + x[1], 0),
    },
    boot: await closure(initial),
    publicEntries,
    publicRoutes: await closure(publicEntries),
    earlyRefresh: refresh ? await closure([refresh]) : undefined,
    privateShell,
    studioPage: studioPage
      ? await closure([...privateEntries, studioPage])
      : undefined,
    requestHome:
      requestPage && requestWorkspace
        ? await closure([...privateEntries, requestPage, requestWorkspace])
        : undefined,
    officeHome: officeModules.length
      ? await closure([...privateEntries, ...officeModules])
      : office
        ? await closure([...privateEntries, office])
        : undefined,
    pagesHome: pagesModules.length
      ? await closure([...privateEntries, ...pagesModules])
      : pages
        ? await closure([...privateEntries, pages])
        : undefined,
    authenticatedMyDay: await closure([
      ...privateEntries,
      ...(myDay ? [myDay] : []),
      ...startupModules,
    ]),
    studioRecords: await closure([...privateEntries, ...studioRoots]),
    flowsHost: flowsHost
      ? await closure([...privateEntries, flowsHost])
      : undefined,
    flowsDashboard: flows ? await closure(flows) : undefined,
    largest: original
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15)
      .map(([name, bytes]) => ({ name, bytes })),
  };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const result = await measureSpaBuild(
    process.argv[2] ?? join(repository, "apps/admin/dist"),
  );
  if (process.argv[3])
    await writeFile(process.argv[3], JSON.stringify(result, null, 2) + "\n");
  console.log(
    JSON.stringify(
      {
        ...result,
        boot: { ...result.boot, assets: undefined },
        studioPage: result.studioPage && {
          ...result.studioPage,
          assets: undefined,
        },
        requestHome: result.requestHome && {
          ...result.requestHome,
          assets: undefined,
        },
        officeHome: result.officeHome && {
          ...result.officeHome,
          assets: undefined,
        },
        pagesHome: result.pagesHome && {
          ...result.pagesHome,
          assets: undefined,
        },
        flowsHost: result.flowsHost && {
          ...result.flowsHost,
          assets: undefined,
        },
        flowsDashboard: result.flowsDashboard && {
          ...result.flowsDashboard,
          assets: undefined,
        },
        studioRecords: { ...result.studioRecords, assets: undefined },
        publicRoutes: { ...result.publicRoutes, assets: undefined },
        privateShell: { ...result.privateShell, assets: undefined },
        authenticatedMyDay: { ...result.authenticatedMyDay, assets: undefined },
      },
      null,
      2,
    ),
  );
}
