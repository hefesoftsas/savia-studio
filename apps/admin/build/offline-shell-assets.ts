// Include operational routes even though React loads them on demand. Only walk
// static imports: optional studio panels and icon catalogs must remain on demand.
const operationalRoutes = [
  "/src/app.tsx",
  "/pwa/register-service-worker.ts",
  "/local-data/workspace-runtime.ts",
  "/studio/studio-page.tsx",
  "/studio-engine/app.tsx",
  "/studio-engine/records.tsx",
  "/studio-engine/record-detail.tsx",
  "/studio-engine/collection-record-form.tsx",
];

type BundleItem = {
  type: string;
  fileName: string;
  isEntry?: boolean;
  facadeModuleId?: string | null;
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
        operationalRoutes.some((route) => item.facadeModuleId?.endsWith(route)))
    )
      visit(item.fileName);
  }
  return assets;
}
