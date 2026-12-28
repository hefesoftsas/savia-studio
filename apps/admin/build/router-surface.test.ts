// @vitest-environment node
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as upstream from "react-router-dom";
import { build } from "vite";
import { expect, it } from "vitest";
import { routerBundles } from "./router-surface";

const adminRoot = fileURLToPath(new URL("..", import.meta.url));
const appComponent = fileURLToPath(
  new URL(
    "../src/features/tenant-sso/tenant-sign-in-links.tsx",
    import.meta.url,
  ),
);

it("keeps the legacy router surface lazy and shares its contexts with the host", async () => {
  const result = await build({
    configFile: false,
    root: adminRoot,
    logLevel: "silent",
    plugins: [
      routerBundles(),
      {
        name: "router-surface-fixture",
        enforce: "pre",
        resolveId(id) {
          if (
            [
              "fixture:host",
              "fixture:legacy",
              "@/i18n/core",
              "@/components/ui/button",
            ].includes(id)
          )
            return "\0" + id;
        },
        load(id) {
          if (id === "\0fixture:host")
            return `
              export { Link, Navigate, Outlet, RouterProvider, useNavigate,
                useLocation, useBlocker, UNSAFE_DataRouterContext,
                UNSAFE_DataRouterStateContext } from "react-router-dom";
              export { TenantSignInSettingsLink } from ${JSON.stringify(appComponent)};
              export const legacy = () => import("fixture:legacy").then(m => m.api);
            `;
          if (id === "\0fixture:legacy")
            return 'import * as api from "react-router-dom"; export { api };';
          if (id === "\0@/i18n/core")
            return "export const useMessages = () => key => key;";
          if (id === "\0@/components/ui/button")
            return "export const Button = ({ children }) => children;";
        },
      },
    ],
    build: {
      write: false,
      modulePreload: false,
      minify: false,
      rollupOptions: {
        input: "fixture:host",
        preserveEntrySignatures: "strict",
        external: [
          "react",
          "react/jsx-runtime",
          "react-dom",
          "react-dom/client",
          "lucide-react",
        ],
        output: {
          entryFileNames: "[name]-[hash].mjs",
          chunkFileNames: "[name]-[hash].mjs",
        },
      },
    },
  });
  const chunks = (Array.isArray(result) ? result : [result])
    .flatMap((output) => output.output)
    .filter((output) => output.type === "chunk");
  const entry = chunks.find((chunk) => chunk.isEntry);
  expect(entry).toBeDefined();
  const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const staticClosure = new Set<string>();
  function visit(name: string) {
    if (staticClosure.has(name)) return;
    const chunk = byName.get(name);
    if (!chunk) return; // External React and other test dependencies.
    staticClosure.add(name);
    expect(
      Object.keys(chunk.modules).some((id) => id.includes("savia-router-full")),
    ).toBe(false);
    chunk.imports.forEach(visit);
  }
  visit(entry!.fileName);
  const full = chunks.filter((chunk) =>
    Object.keys(chunk.modules).some((id) => id.includes("savia-router-full")),
  );
  expect(full.length).toBeGreaterThan(0);
  expect(full.every((chunk) => !staticClosure.has(chunk.fileName))).toBe(true);

  const directory = await mkdtemp(join(tmpdir(), "savia-router-test-"));
  try {
    // Resolve the external React instance from the same installation as Vitest.
    await symlink(
      join(adminRoot, "node_modules"),
      join(directory, "node_modules"),
      "dir",
    );
    await Promise.all(
      chunks.map((chunk) =>
        writeFile(join(directory, chunk.fileName), chunk.code),
      ),
    );
    const host = await import(
      /* @vite-ignore */ pathToFileURL(join(directory, entry!.fileName)).href
    );
    const legacy = await host.legacy();
    expect(Object.keys(legacy).sort()).toEqual(Object.keys(upstream).sort());
    for (const name of Object.keys(upstream) as Array<keyof typeof upstream>)
      expect(typeof legacy[name]).toBe(typeof upstream[name]);
    for (const name of [
      "Link",
      "Navigate",
      "Outlet",
      "RouterProvider",
      "useNavigate",
      "useLocation",
      "useBlocker",
      "UNSAFE_DataRouterContext",
      "UNSAFE_DataRouterStateContext",
    ])
      expect(legacy[name]).toBe(host[name]);

    function LegacyChild() {
      const value = legacy.useOutletContext();
      const data = legacy.useLoaderData();
      const location = legacy.useLocation();
      legacy.useBlocker(false);
      return createElement(
        "div",
        null,
        value,
        data.value,
        location.pathname,
        createElement(host.TenantSignInSettingsLink, { tenantId: 42 }),
      );
    }
    const router = legacy.createMemoryRouter(
      [
        {
          path: "/",
          element: createElement(host.Outlet, { context: "parent-context" }),
          children: [
            {
              id: "child",
              index: true,
              loader: () => ({ value: "loader-data" }),
              element: createElement(LegacyChild),
            },
          ],
        },
      ],
      { hydrationData: { loaderData: { child: { value: "loader-data" } } } },
    );
    try {
      const html = renderToStaticMarkup(
        createElement(host.RouterProvider, { router }),
      );
      expect(html).toContain("parent-context");
      expect(html).toContain("loader-data");
      expect(html).toContain("/service-credentials?tenantId=42");
    } finally {
      router.dispose();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 30_000);
