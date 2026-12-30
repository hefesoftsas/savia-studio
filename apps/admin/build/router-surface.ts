import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { parse, type Program } from "acorn";
import { build, transform } from "esbuild";
import type { Plugin } from "vite";

// Workspace ZIPs can import any router export. A namespace import of the full
// package would make the browser download server rendering, framework mode and
// hydration on the very first route. All consumers must still share the exact
// same context objects and hooks, including when a ZIP is opened later.
const entry = "\0savia-router-surface";
const core = "\0savia-router-core";
const extra = "\0savia-router-full";
const shellExports = new Set([
  "Link",
  "Navigate",
  "Outlet",
  "Route",
  "RouterProvider",
  "Routes",
  "UNSAFE_DataRouterContext",
  "UNSAFE_DataRouterStateContext",
  "createHashRouter",
  "matchPath",
  "useBlocker",
  "useInRouterContext",
  "useLocation",
  "useMatch",
  "useNavigate",
  "useNavigationType",
  "useParams",
  "useSearchParams",
]);

export function routerBundles(): Plugin {
  let modules: ReturnType<typeof splitRouter> | undefined;
  return {
    name: "savia-router-surface",
    apply: "build",
    enforce: "pre",
    resolveId(id) {
      if (id === "react-router-dom") return entry;
      if (id === "savia-router-core") return core;
      if (id === "savia-router-full") return extra;
    },
    async load(id) {
      if (id !== core && id !== entry && id !== extra) return;
      modules ??= splitRouter();
      return { code: (await modules)[id], moduleSideEffects: false };
    },
  };
}

type Statement = Program["body"][number];
function statements(source: string) {
  return parse(source, { ecmaVersion: "latest", sourceType: "module" }).body;
}
function bindings(node: Statement): string[] {
  switch (node.type) {
    case "ImportDeclaration":
      return node.specifiers.map(({ local }) => local.name);
    case "FunctionDeclaration":
      return [node.id.name];
    case "VariableDeclaration":
      return node.declarations.map(({ id }) => {
        if (id.type !== "Identifier")
          throw new Error("Unexpected router binding");
        return id.name;
      });
    case "ExpressionStatement":
    case "TryStatement":
    case "ExportNamedDeclaration":
      return [];
    default:
      throw new Error(
        "Review router initialization before splitting " + node.type,
      );
  }
}

// Only move declarations with no observable initialization. Keep all calls,
// effects and their dependencies in the original order and in one module.
// Unused mutable bindings stay beside the functions which assign them.
function canDefer(node: Statement) {
  return (
    node.type === "FunctionDeclaration" ||
    (node.type === "VariableDeclaration" &&
      node.declarations.every(
        ({ init }) =>
          !init ||
          init.type === "Literal" ||
          init.type === "ArrowFunctionExpression" ||
          init.type === "FunctionExpression",
      ))
  );
}

async function splitRouter() {
  // Review top-level effects and shared state when the dependency changes.
  const require = createRequire(import.meta.url);
  const routerRequire = createRequire(require.resolve("react-router-dom"));
  if (
    require("react-router-dom/package.json").version !== "7.18.8" ||
    routerRequire("react-router/package.json").version !== "7.18.8"
  ) {
    throw new Error(
      "Check router-surface.test.ts against the new React Router version",
    );
  }
  const result = await build({
    stdin: {
      contents: 'export * from "react-router-dom";',
      resolveDir: fileURLToPath(new URL("../", import.meta.url)),
    },
    bundle: true,
    write: false,
    target: "es2022",
    platform: "browser",
    format: "esm",
    external: ["react", "react-dom"],
    define: { "process.env.NODE_ENV": '"production"' },
    legalComments: "eof",
  });
  const source = result.outputFiles[0]!.text;
  const body = statements(source);
  const exports = body.pop();
  if (
    exports?.type !== "ExportNamedDeclaration" ||
    exports.source ||
    exports.declaration ||
    body.some((node) => node.type === "ExportNamedDeclaration")
  ) {
    throw new Error(
      "Expected one final named export list from the router bundle",
    );
  }
  const names = exports.specifiers.map(({ local, exported }) => {
    if (local.type !== "Identifier" || exported.type !== "Identifier")
      throw new Error("Unexpected router export");
    return { local: local.name, name: exported.name };
  });
  const roots = names.filter(({ name }) => shellExports.has(name));
  if (roots.length !== shellExports.size)
    throw new Error("Missing shell router export");

  // Let esbuild resolve lexical references, including nested closures and
  // shadowing. Use the result for reachability only, never copy transformed
  // code into either half or instantiate a second React Router.
  const keep = new Set([
    ...roots.map(({ local }) => local),
    ...body.filter((node) => !canDefer(node)).flatMap(bindings),
  ]);
  const shaken = await transform(
    source.slice(0, exports.start) + "export { " + [...keep].join(",") + " };",
    { format: "esm", treeShaking: true, target: "esnext" },
  );
  const needed = new Set(statements(shaken.code).flatMap(bindings));
  const shared = new Set<string>();
  const primary: string[] = [];
  const optional: string[] = [];
  for (const node of body) {
    const locals = bindings(node);
    const eager = !canDefer(node) || locals.some((name) => needed.has(name));
    if (eager) locals.forEach((name) => shared.add(name));
    (eager ? primary : optional).push(source.slice(node.start, node.end));
  }
  if ([...needed].some((name) => !shared.has(name)))
    throw new Error("Router optimization renamed a shared binding");

  const common = [...shared].join(",");
  const api = names.filter(({ local }) => shared.has(local));
  const deferred = names.filter(({ local }) => !shared.has(local));
  const specifiers = (items: typeof names) =>
    items.map(({ local, name }) => local + " as " + name).join(",");
  return {
    [core]:
      primary.join("\n") +
      "\nexport { " +
      common +
      " };" +
      source.slice(exports.end),
    [extra]:
      "import { " +
      common +
      ' } from "savia-router-core";\n' +
      optional.join("\n") +
      "\nexport { " +
      specifiers(deferred) +
      " };",
    [entry]:
      "export { " +
      specifiers(api) +
      ' } from "savia-router-core";\n' +
      "export { " +
      deferred.map(({ name }) => name).join(",") +
      ' } from "savia-router-full";',
  };
}
