import { routeStyles } from "./build/route-styles.ts";
import { routerBundles } from "./build/router-surface.ts";
import { workspaceModulesPlugin } from "./build/workspace-modules.ts";
import { companionDownloadsResponse } from "./src/companion-downloads-catalog.ts";
import { PUBLIC_VISITOR_ROUTE_DENYLIST } from "./src/pwa/deployment-recovery.ts";
import {
  SERVICE_ROUTE_EXACT,
  SERVICE_ROUTE_PREFIX,
} from "./src/service-routes.ts";
import { adminServiceProxy } from "./build/service-proxy.ts";
import { pluginDevelopmentReload } from "./build/plugin-development.ts";
import { officePlugin } from "./build/office-plugin.ts";
import {
  collectOfflineShellAssets,
  offlineShellManifest,
} from "./build/offline-shell-assets.ts";
import { reactSandboxPlugin } from "./build/react-sandbox-plugin.ts";
import { pluginIdeRuntimePlugin } from "./build/plugin-ide-runtime.ts";
import { nativePolyglotEntries } from "./build/polyglot-entries.ts";
import { earlySessionPlugin } from "./build/early-session.ts";
import { compactBrandIcons } from "./build/compact-brand-icons.ts";
import { saviaCodeSplitting } from "./build/manual-chunks.ts";
import { flowsAvailabilityPlugin, flowsPlugin } from "./build/flows-plugin.ts";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { saviaBootHtml, saviaLoadingCss } from "@savia/tenant-host/loading";

// Include the CRM route and its static dependencies without precaching the
// thousands of optional icon/editor chunks shipped by the application.
const offlineShellAssets = new Map<string, number>();
function offlineShellPlugin(): Plugin {
  return {
    name: "savia-offline-shell",
    apply: "build",
    // Vite removes JS placeholders for CSS-only chunks during generateBundle.
    // Record the final graph before Workbox runs in closeBundle.
    writeBundle(_options, bundle) {
      offlineShellAssets.clear();
      for (const [name, size] of collectOfflineShellAssets(bundle)) {
        offlineShellAssets.set(name, size);
      }
    },
  };
}

const useLocalApi = process.env.SAVIA_DEV_USE_LOCAL_API === "true";
const devApiTarget =
  (useLocalApi ? undefined : process.env.SAVIA_DEV_API_URL) ||
  "http://127.0.0.1:8787";

export default defineConfig({
  publicDir: process.env.SAVIA_ADMIN_PUBLIC_DIR || "public",
  envDir:
    process.env.SAVIA_ADMIN_IGNORE_ENV_FILES === "true" ? false : undefined,
  // The full-stack launcher sends browser requests through the local proxy.
  define: useLocalApi
    ? { "import.meta.env.VITE_SAVIA_API_URL": "undefined" }
    : undefined,
  plugins: [
    {
      name: "savia-boot-splash",
      transformIndexHtml: {
        order: "pre",
        handler(html) {
          return html
            .replace("/* savia-loading */", saviaLoadingCss)
            .replace("<!-- savia-boot -->", saviaBootHtml);
        },
      },
    },
    routeStyles(),
    routerBundles(),
    workspaceModulesPlugin(),
    earlySessionPlugin(),
    nativePolyglotEntries(),
    compactBrandIcons(),
    {
      name: "savia-configurable-lucide-icons",
      enforce: "pre",
      resolveId(source, importer) {
        const lookupQuery = "?savia-configurable-icon";
        if (
          !importer?.endsWith(lookupQuery) ||
          !/^\.\/[\w-]+\.mjs$/.test(source)
        )
          return null;
        // Resolve legacy aliases to the same lazy module as their canonical IDs.
        return this.resolve(`${source}${lookupQuery}`, importer, {
          skipSelf: true,
        });
      },
    },
    {
      name: "companion-download-catalog",
      configureServer(server) {
        server.middlewares.use(
          "/companion-downloads.json",
          async (request, response) => {
            const result = await companionDownloadsResponse(
              new Request("http://localhost/companion-downloads.json", {
                method: request.method,
              }),
            );
            response.statusCode = result.status;
            result.headers.forEach((value, name) =>
              response.setHeader(name, value),
            );
            response.end(await result.text());
          },
        );
      },
    },
    react(),
    flowsAvailabilityPlugin(),
    flowsPlugin(),
    pluginDevelopmentReload(),
    officePlugin(),
    tailwindcss(),
    reactSandboxPlugin(),
    pluginIdeRuntimePlugin(),
    offlineShellPlugin(),
    // App shell precache for airplane-mode boot. Data stays in the Dexie
    // collection replica: no runtime caching of /v1/* here, so no API
    // payload (or credential-adjacent response) ever lands in Cache Storage.
    VitePWA({
      registerType: "autoUpdate",
      // Only the private bootstrap registers a worker; public visitors must not
      // download the administrative offline shell.
      injectRegister: false,
      manifest: false,
      workbox: {
        // Manual registration disables the plugin's autoUpdate defaults.
        // Activate the replacement shell even while existing tabs are open;
        // DeploymentUpdateNotice lets the user choose when to reload the page.
        skipWaiting: true,
        clientsClaim: true,
        navigateFallback: "index.html",
        navigateFallbackDenylist: [
          /^\/downloads\//,
          SERVICE_ROUTE_PREFIX,
          SERVICE_ROUTE_EXACT,
          ...PUBLIC_VISITOR_ROUTE_DENYLIST,
          /^\/register(?:\/|\?|$)/,
          /^\/office(?:\/|\?|$)/,
          /^\/plugin-editor(?:\.html)?(?:\/|\?|$)/,
          /^\/flows-ui(?:\/|\?|$)/,
        ],
        cleanupOutdatedCaches: true,
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        // Precache only the boot shell: dist ships ~9k chunks (43 MB),
        // precaching all of it would tax first visits. Remaining
        // same-origin assets cache on first use below.
        globIgnores: ["assets/plugin-editor-vendor-*.js"],
        globPatterns: [
          "index.html",
          "assets/*.js",
          "assets/*.css",
          // The package manifest is the version gate even for precompiled
          // entries. Let Workbox revision it with the corresponding build.
          "workspace-modules/*/*/manifest.json",
          "workspace-modules/custom.personal-office-suite/*/screen.js",
          "*.{ico,png,svg,webp,webmanifest}",
        ],
        manifestTransforms: [
          async (entries) => {
            // dist ships thousands of lazy chunks: precaching `assets/*.js`
            // verbatim forces every deployment to download tens of MB before
            // the replacement worker can activate, which times out the
            // post-deploy recovery on mobile networks. Keep only the boot
            // shell's scripts and styles (+ index and top-level statics); the rest stays
            // on-demand via runtimeCaching.
            const manifest = offlineShellManifest(entries, offlineShellAssets);
            return { manifest, warnings: [] };
          },
        ],
        runtimeCaching: [
          {
            // Same-origin app assets only. /v1/* and /api/* are excluded
            // on purpose: API payloads live in scoped IndexedDB replicas,
            // never in Cache Storage.
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin &&
              !url.pathname.startsWith("/v1") &&
              !url.pathname.startsWith("/api") &&
              !url.pathname.startsWith("/office/") &&
              // Module manifests carry integrity hashes. Revalidate their
              // fixed script and stylesheet URLs with the same deployment.
              !url.pathname.startsWith("/workspace-modules/") &&
              // Never CacheFirst unhashed Vite dev modules (/src/*.css, /@vite/*, /node_modules/*).
              !url.pathname.startsWith("/src/") &&
              !url.pathname.startsWith("/@") &&
              !url.pathname.startsWith("/node_modules/") &&
              (url.pathname.startsWith("/assets/") ||
                /\.(js|css|woff2?|ttf|eot)$/.test(url.pathname)),
            handler: "CacheFirst",
            options: {
              cacheName: "savia-shell",
              expiration: { maxEntries: 300, maxAgeSeconds: 30 * 24 * 3600 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      devOptions: {
        enabled: true,
        type: "module",
      },
    }),
  ],
  resolve: {
    dedupe: [
      "react",
      "react-dom",
      "react-router",
      "react-router-dom",
      "ra-core",
      "@tanstack/react-query",
      "sonner",
    ],
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "@thesvg-icon-dist": fileURLToPath(
        new URL("./node_modules/@thesvg/react/dist", import.meta.url),
      ),
      "@lucide-icon-dist": fileURLToPath(
        new URL("./node_modules/lucide-react/dist/esm/icons", import.meta.url),
      ),
    },
  },
  build: {
    outDir: process.env.SAVIA_ADMIN_OUT_DIR || "dist",
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        pluginEditor: fileURLToPath(
          new URL("./plugin-editor.html", import.meta.url),
        ),
        office: fileURLToPath(new URL("./office/index.html", import.meta.url)),
      },
      output: {
        // Agrupa vendors compartidos para evitar decenas de chunks
        // diminutos (un icono = un roundtrip de ~130ms en el HAR).
        // El código de rutas sigue con code-splitting por lazy().
        // Excepción: los iconos de lookup por `import.meta.glob`
        // (lucide dist/esm/icons, @thesvg dist) DEBEN quedar divididos:
        // fusionarlos crea un único chunk eager de ~32 MB.
        codeSplitting: saviaCodeSplitting,
      },
    },
  },
  server: {
    proxy: adminServiceProxy(devApiTarget),
  },
  // The visual selector first imports TypeScript from a worker. Discovering it
  // after a draft opens otherwise makes Vite restart the page mid-inspection.
  optimizeDeps: { include: ["typescript"] },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    testTimeout: 15000,
    hookTimeout: 30000,
  },
});
