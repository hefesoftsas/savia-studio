// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { resolveConfig } from "vite";
import { expect, it, vi } from "vitest";

it("activates the generated replacement worker without waiting for old tabs to close", async () => {
  const output = await mkdtemp(join(tmpdir(), "savia-worker-lifecycle-"));
  try {
    await writeFile(join(output, "index.html"), "<html>Savia</html>");
    const config = await resolveConfig(
      { build: { outDir: output }, logLevel: "silent" },
      "build",
    );
    const pwa = config.plugins.find(
      (plugin) => plugin.name === "vite-plugin-pwa",
    );
    expect(pwa).toBeDefined();
    await pwa!.api.generateSW();

    const skipWaiting = vi.fn();
    const clientsClaim = vi.fn();
    const listeners = new Map<string, unknown>();
    const self = {
      skipWaiting,
      addEventListener: (name: string, callback: unknown) =>
        listeners.set(name, callback),
    };
    const pushScript = await readFile(
      join(import.meta.dirname, "../public/savia-notifications-v1.js"),
      "utf8",
    );
    const importScripts = vi.fn((url: string) => {
      expect(url).toBe("/savia-notifications-v1.js");
      runInNewContext(pushScript, { self, URL });
    });
    const navigationDenylist: RegExp[] = [];
    const matchesCache: Array<
      (context: { url: URL; sameOrigin: boolean }) => boolean
    > = [];
    // Execute the emitted worker, rather than checking the requested plugin
    // options: autoUpdate alone is ignored when injectRegister is false.
    runInNewContext(await readFile(join(output, "sw.js"), "utf8"), {
      self,
      importScripts,
      define: (
        _dependencies: string[],
        initialize: (workbox: object) => void,
      ) =>
        initialize({
          clientsClaim,
          precacheAndRoute: vi.fn(),
          cleanupOutdatedCaches: vi.fn(),
          registerRoute: (match: unknown) => {
            if (typeof match === "function")
              matchesCache.push((context) => match(context));
          },
          createHandlerBoundToURL: vi.fn(),
          NavigationRoute: class {
            constructor(_handler: unknown, options: { denylist?: RegExp[] }) {
              navigationDenylist.push(...(options.denylist ?? []));
            }
          },
          CacheFirst: class {},
          ExpirationPlugin: class {},
          CacheableResponsePlugin: class {},
        }),
    });
    expect(importScripts).toHaveBeenCalledOnce();
    expect(typeof listeners.get("push")).toBe("function");
    expect(typeof listeners.get("notificationclick")).toBe("function");
    expect(skipWaiting).toHaveBeenCalledOnce();
    expect(clientsClaim).toHaveBeenCalledOnce();
    expect(pwa!.api.registerSWData()).toBeUndefined();
    const cached = (path: string) =>
      matchesCache.some((match) =>
        match({ url: new URL(path, "https://savia.test"), sameOrigin: true }),
      );
    expect(cached("/assets/app-a123.js")).toBe(true);
    for (const asset of ["manifest.json", "screen.js", "screen.css"]) {
      expect(
        cached(
          "/workspace-modules/custom.personal-companion-recordings/2.0.0/" +
            asset,
        ),
      ).toBe(false);
    }
    for (const devPath of [
      "/src/styles/globals.css",
      "/src/features/studio-engine/style.css",
      "/src/main.js",
      "/@vite/client.js",
      "/node_modules/.vite/deps/chunk-1234.js",
    ]) {
      expect(cached(devPath), devPath).toBe(false);
    }
    // Cloudflare canonicalizes standalone HTML to an extensionless URL.
    // Both forms must reach that document instead of the admin shell.
    for (const path of [
      "/office",
      "/office?base=%2Fv1%2Foffice-documents&file=doc-1",
      "/office/?base=%2Fv1%2Foffice-documents&file=doc-1",
      "/plugin-editor.html",
      "/plugin-editor",
      "/plugin-editor?version=2",
      "/plugin-editor.html?version=2",
      "/downloads/savia-plugin-authoring-0.1.0.vsix",
      "/downloads/savia-plugin-authoring-0.1.0.vsix.sha256",
      "/api/auth/get-session",
      "/v1/tenants",
      "/health",
      "/docs?theme=dark",
      "/llms.txt",
      "/openapi.json",
      "/mcp",
      "/webhooks/whatsapp",
      "/s/b/0123456789abcdef",
      "/s/p/0123456789abcdef01234567",
      "/.well-known/oauth-protected-resource",
    ]) {
      expect(
        navigationDenylist.some((pattern) => pattern.test(path)),
        path,
      ).toBe(true);
    }
    for (const path of [
      "/plugin-studio",
      "/office-suite?tab=documents",
      "/docs-guide",
    ]) {
      expect(
        navigationDenylist.some((pattern) => pattern.test(path)),
        path,
      ).toBe(false);
    }
  } finally {
    await rm(output, { recursive: true, force: true });
  }
}, 30_000);
