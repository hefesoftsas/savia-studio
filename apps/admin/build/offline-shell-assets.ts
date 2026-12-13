// Include operational routes even though React loads them on demand. Only walk
// static imports: optional studio panels and icon catalogs must remain on demand.
const operationalRoutes = [
  "/src/app.tsx",
  "/consent/cookie-preferences-dialog.tsx",
  "/src/auth/initial-refresh.ts",
  "/tenants/tenant-pages.tsx",
  "/api/administration-providers.ts",
  "/users/password-reset-page.tsx",
  "/bookings/booking-workspace-picker.tsx",
  "/components/admin/account-menu.tsx",
  "/pages/page-create-options.tsx",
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
  "/studio-engine/record-history-settings-form.tsx",
  "/studio-engine/crm-provider-logo.tsx",
  "/studio-engine/audit-panel.tsx",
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
