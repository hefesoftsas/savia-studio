// Include operational routes even though React loads them on demand. Only walk
// static imports: optional studio panels and icon catalogs must remain on demand.
const operationalRoutes = [
  "/src/app.tsx",
  "/savia-request/savia-request-provider.tsx",
  "/tour/screen-guide.ts",
  "/tour/tour-dialog.tsx",
  "/pwa/pwa-install-dialog.tsx",
  "/office/office-api.ts",
  "/office-suite/office-suite-page.tsx",
  "/office-suite/office-share-panel.tsx",
  "/pages/page-archive.tsx",
  "/pages/pages-sidebar.tsx",
  "/pages/pages-page.tsx",
  "/pages/save-link-page.tsx",
  "/personal-integrations/my-day-page.tsx",
  "/bookings/booking-route.tsx",
  "/consent/cookie-preferences-dialog.tsx",
  "/src/auth/initial-refresh.ts",
  "/tenants/tenant-pages.tsx",
  "/api/administration-providers.ts",
  "/users/password-reset-page.tsx",
  "/bookings/booking-workspace-picker.tsx",
  "/components/admin/account-menu.tsx",
  "/components/tour/screen-guide.ts",
  "/components/admin/toast.ts",
  "/pages/page-create-options.tsx",
  "/pages/pages-delete-dialog.tsx",
  "/pages/document-pane.tsx",
  "/components/admin/sidebar-drag.tsx",
  "/components/admin/windowed-rows.tsx",
  "/components/ui/drawer.tsx",
  "/components/ui/tooltip.tsx",
  "/assistant/assistant-panel.tsx",
  "/pwa/register-service-worker.ts",
  "/pwa/pwa-install-steps.tsx",
  "/local-data/workspace-runtime.ts",
  "/local-data/query-filters.ts",
  "/studio-shared/src/record-validation.ts",
  "/studio/studio-page.tsx",
  "/studio-engine/app.tsx",
  "/studio-engine/screen-management-page.tsx",
  "/studio-engine/pending-record-attachments.tsx",
  "/studio-engine/record-actions.tsx",
  "/studio-engine/public-quote-action.tsx",
  "/studio-engine/record-history-settings-form.tsx",
  "/studio-engine/crm-provider-logo.tsx",
  "/studio-engine/audit-panel.tsx",
  "/studio-engine/compiled-extension-screen.tsx",
  "/studio-engine/custom-plugin-frame.tsx",
  "/studio-engine/records.tsx",
  // The default list exporter loads its encoder only on demand.
  "/jsonexport/dist/index.js",
  "/studio-engine/rich-text-markdown.tsx",
  "/studio-engine/record-detail.tsx",
  "/studio-engine/collection-record-form.tsx",
];

type BundleItem = {
  type: string;
  fileName: string;
  isEntry?: boolean;
  facadeModuleId?: string | null;
  moduleIds?: readonly string[];
  imports?: string[];
  code?: string;
  source?: string | Uint8Array;
  viteMetadata?: { importedCss: ReadonlySet<string> };
};

export function collectOfflineShellAssets(bundle: Record<string, BundleItem>) {
  const assets = new Map<string, number>();
  const visit = (name: string) => {
    if (assets.has(name)) return;
    const item = bundle[name];
    if (!item || item.type !== "chunk") return;
    assets.set(name, Buffer.byteLength(item.code ?? ""));
    for (const css of item.viteMetadata?.importedCss ?? []) {
      const style = bundle[css];
      if (style?.type === "asset" && style.source !== undefined)
        assets.set(css, Buffer.byteLength(style.source));
    }
    item.imports?.forEach(visit);
  };
  for (const item of Object.values(bundle)) {
    if (
      item.type === "chunk" &&
      ((item.isEntry &&
        !item.facadeModuleId?.includes("/office/") &&
        !item.facadeModuleId?.endsWith("/plugin-editor.html")) ||
        operationalRoutes.some((route) =>
          item.facadeModuleId?.endsWith(route),
        ) ||
        // Shared chunks can have no facade when a route is both statically
        // imported by a panel and lazily imported by the Studio workspace.
        item.moduleIds?.some((id) =>
          operationalRoutes.some((route) => id.endsWith(route)),
        ))
    )
      visit(item.fileName);
  }
  return assets;
}

// Keep old public URLs available to installed clients without making every
// new worker download a duplicate logo and two retired icon sets. The app
// still needs the WebP logo, its PNG fallback and the regular v3 icons.
const legacyArtwork = new Set([
  "logo.png",
  "apple-touch-icon-v3.png",
  "apple-touch-icon-v4.png",
  "savia-maskable-192-v3.png",
  "savia-maskable-192-v4.png",
  "savia-maskable-512-v3.png",
  "savia-maskable-512-v4.png",
]);

/** Only precache files Workbox found in the completed output directory. */
export function offlineShellManifest<T extends { url: string }>(
  entries: readonly T[],
  shell: ReadonlyMap<string, number>,
) {
  const missing = new Set(shell.keys());
  const manifest = entries.filter(({ url }) => {
    if (missing.delete(url)) return true;
    return (
      !legacyArtwork.has(url) &&
      !url.startsWith("assets/") &&
      !url.startsWith("flows-ui/")
    );
  });
  // One 404 during installation prevents the whole worker from activating.
  // Do not synthesize a URL or silently omit a required offline dependency.
  if (missing.size)
    throw new Error(`Missing offline shell assets: ${[...missing].join(", ")}`);
  return manifest;
}
