// Keep common controls independent of private hooks. Group small modules
// already used together so opening a workspace needs fewer requests.
const adminChunks = new Map([
  ["features/office-suite/storage-provider-icon.tsx", "office-storage-icons"],
  ["features/office/new-office-file.ts", "office-formats"],
  // The history client calls the same transport as the records list.
  // Keep history UI, the replica and the Studio runtime outside this group.
  ["features/studio-engine/api.ts", "studio-api"],
  ["features/studio-engine/record-path.ts", "studio-api"],
  ["features/studio-engine/record-history-client.ts", "studio-api"],
  // The Studio list includes both sets of captions on first render.
  ["i18n/locales/record-list.ts", "record-list"],
  ["i18n/locales/studio-screen-actions.ts", "record-list"],
  ["features/studio-engine/collection-capabilities.ts", "record-helpers"],
  ["features/studio-engine/table-scroll.ts", "record-helpers"],
  ["components/ui/button.tsx", "ui-base"],
  // Public forms and private lists both use these controls. Bundle the
  // React-only hooks here to avoid a separate request at the end of a
  // cold Studio list load. Keep private session dependencies out.
  ["hooks/use-retry-blocked.ts", "entry-controls"],
  ["features/studio-engine/use-debounced-search.ts", "entry-controls"],
  ["features/bookings/booking-access-messages.ts", "entry-controls"],
  ["features/pages/pages-sidebar-messages.ts", "entry-controls"],
  ["components/ui/input.tsx", "entry-controls"],
  ["components/ui/alert.tsx", "display-controls"],
  ["components/ui/badge.tsx", "display-controls"],
  ["components/ui/card.tsx", "display-controls"],
  ["components/ui/pagination.tsx", "display-controls"],
  ["i18n/locales/pagination.ts", "display-controls"],
  ["components/ui/textarea.tsx", "display-controls"],
  // Locale and connectivity checks run on public pages as well as in Admin.
  // Following every import here also pulls in the full React Admin namespace.
  ["i18n/core.ts", "boot-common"],
  ["i18n/app-locale.ts", "boot-common"],
  ["components/admin/use-loading-delay.ts", "boot-common"],
  ["offline/connectivity-status.ts", "boot-common"],
  ["lib/utils.ts", "ui-base"],
  ["auth/auth-session.ts", "http-common"],
  ["api/request-timeout.ts", "http-common"],
  ["api/response-body-timeout.ts", "http-common"],
  ["api/response-media-type.ts", "http-common"],
  ["api/retry-after.ts", "http-common"],
  ["offline/offline-error.ts", "http-common"],
  ["auth/admin-authorize-url.ts", "tenant-host"],
  ["auth/session-generation.ts", "http-common"],
  // Private entry dependencies shared by independently loaded workspaces.
  // Keep their transitive dependencies outside this group.
  ["api/api-client.ts", "session-hooks"],
  ["api/tenant-workspaces-client.ts", "session-hooks"],
  ["features/assistant/assistant-context.tsx", "session-hooks"],

  ["features/notifications/client.ts", "session-hooks"],
  ["features/notifications/queries.ts", "session-hooks"],
  ["api/pages-read-cache.ts", "session-hooks"],
  ["features/savia-request/savia-request-route.ts", "session-hooks"],
  ["features/studio-engine/use-lookup-icon.ts", "session-hooks"],
  ["features/studio/studio-navigation.ts", "session-hooks"],
  ["features/studio/studio-route.ts", "session-hooks"],
  ["features/workspace-catalog/metadata.ts", "session-hooks"],
  ["features/tenant-branding/tenant-branding-provider.tsx", "session-hooks"],
  ["features/tenants/current-tenant-query.ts", "session-hooks"],
  ["features/tenants/local-studio-workspace.ts", "session-hooks"],
  ["features/tenants/use-current-tenant.ts", "session-hooks"],
  ["i18n/locales/realtime-messages.ts", "session-hooks"],
  ["queries/query-policy.ts", "session-hooks"],
  ["realtime/read-invalidation.ts", "session-hooks"],
  ["auth/logout-progress.ts", "session-hooks"],
  ["auth/session-scope.ts", "session-hooks"],
  ["offline/use-online-status.ts", "session-hooks"],
  ["queries/query-keys.ts", "session-hooks"],
  ["queries/read-state.ts", "session-hooks"],
  ["realtime/use-realtime.ts", "session-hooks"],
  ["realtime/use-realtime-query.ts", "session-hooks"],
  ["realtime/use-realtime-refresh.tsx", "session-hooks"],
  ["components/ui/skeleton.tsx", "loading-ui"],
  ["components/ui/table.tsx", "loading-ui"],
  ["components/admin/route-loading.tsx", "loading-ui"],
  ["i18n/locales/skeletons.ts", "loading-ui"],
  ["i18n/locales/background-refresh.ts", "loading-ui"],
  ["components/admin/page-skeletons.tsx", "loading-ui"],
  ["components/admin/table-skeleton.tsx", "loading-ui"],
  ["components/admin/read-refresh-status.tsx", "loading-ui"],
]);

// These exports back the shared locale store. Leave forms, controllers
// and the package namespace with the screens that actually request them.
const localeModules = new Set([
  "i18n/I18nContext.js",
  "i18n/substituteTokens.js",
  "i18n/useI18nProvider.js",
  "i18n/useLocaleState.js",
  "i18n/useSetLocale.js",
  "store/StoreContext.js",
  "store/StoreContextProvider.js",
  "store/useStoreContext.js",
  "store/useStore.js",
  "store/memoryStore.js",
  "util/useEvent.js",
]);
const adminDist = "/node_modules/ra-core/dist/";

export function adminModuleChunk(id: string) {
  const clean = id.replaceAll("\\", "/").split("?")[0]!;
  const index = clean.lastIndexOf(adminDist);
  if (
    clean.endsWith("/packages/studio-shared/src/plugin-localization.ts") ||
    (index !== -1 && localeModules.has(clean.slice(index + adminDist.length)))
  )
    return "boot-common";
  // All four list and editor consumers already import the private hooks.
  // Avoid a separate HTTP/1 request for this small, dependency-free helper.
  if (clean.endsWith("/node_modules/ra-core/dist/util/shallowEqual.js"))
    return "session-hooks";
  // Keep the existing star icon with the list captions. The configurable
  // icon catalog uses a separate query variant and must remain independent.
  if (
    id
      .replaceAll("\\", "/")
      .endsWith("/node_modules/lucide-react/dist/esm/icons/star.mjs")
  )
    return "record-list";
  // The format helpers are already required when rendering the Office list.
  if (clean.endsWith("/packages/studio-shared/src/office.ts"))
    return "office-formats";
  if (
    /\/node_modules\/@thesvg\/react\/dist\/(google-drive|microsoft-onedrive)\.js$/.test(
      clean,
    )
  )
    return "office-storage-icons";
  // The shell reads the extension registry and plugin contracts together.
  // Let the bundler place the release catalog independently. Hosted catalogs
  // import schemas and classes that depend on these session exports.
  if (
    /\/packages\/studio-shared\/src\/(extension-registry-view|plugin-api)\.ts$/.test(
      clean,
    )
  )
    return "session-hooks";
  // The private sidebar always reads sections and applies branding.
  // Keep the schema, lookup catalog and branding editor out of this group.
  if (
    /\/packages\/studio-shared\/src\/screen-navigation-values\.ts$/.test(
      clean,
    ) ||
    /\/packages\/tenant-host\/src\/(branding|color-theme)\.ts$/.test(clean)
  )
    return "session-hooks";
  if (
    /\/packages\/studio-shared\/src\/(canonical-json|record-runtime|record-table-columns|field-label-values|map-location-value)\.ts$/.test(
      clean,
    )
  )
    return "record-helpers";
  // A label needs the positioning engine and its Radix adapters together.
  // Exclude their transitive dependencies and the optional popover itself.
  if (
    /\/node_modules\/(?:@floating-ui\/(?:core|utils|dom|react-dom)|@radix-ui\/react-(?:popper|arrow|visually-hidden|tooltip))\/dist\/[^/]+\.mjs$/.test(
      clean,
    ) ||
    clean.endsWith("/apps/admin/src/components/ui/tooltip.tsx")
  )
    return "positioned-labels";
  const root = "/apps/admin/src/";
  const start = clean.lastIndexOf(root);
  return start === -1
    ? undefined
    : adminChunks.get(clean.slice(start + root.length));
}

// The private session hooks already import these React Admin contexts. Keep public
// i18n and store hooks, optional controllers and editors out of this group.
const privateContexts = new Set([
  "auth/AuthContext.js",
  "auth/useAuthProvider.js",
  "auth/useCanAccess.js",
  "auth/useLogout.js",
  "auth/useLogoutIfAccessDenied.js",
  "auth/usePermissions.js",
  "controller/record/RecordContext.js",
  "controller/record/useRecordContext.js",
  "core/ResourceContext.js",
  "core/ResourceDefinitionContext.js",
  "dataProvider/DataProviderContext.js",
  "dataProvider/defaultDataProvider.js",
  "dataProvider/undo/AddUndoableMutationContext.js",
  "core/useResourceContext.js",
  "notification/AddNotificationContext.js",
  "notification/useAddNotificationContext.js",
  "notification/useNotify.js",
  "routing/BasenameContext.js",
  "routing/RouterProviderContext.js",
  "routing/adapters/reactRouterProvider.js",
  "routing/useBasename.js",
  "routing/useCreatePath.js",
  "routing/useLocation.js",
  "routing/useNavigate.js",
  "store/useResetStore.js",
]);

export function privateContextChunk(id: string) {
  const path = id.replaceAll("\\", "/").split("?")[0]!;
  const index = path.lastIndexOf(adminDist);
  return index !== -1 &&
    privateContexts.has(path.slice(index + adminDist.length))
    ? "session-hooks"
    : null;
}

// Shared by the initial public and private controls. Do not include menus,
// focus navigation or their dependencies in the common boot graph.
const bootPrimitives = new Set([
  "primitive",
  "react-primitive",
  "react-dismissable-layer",
  "react-portal",
  "react-presence",
  "react-use-controllable-state",
  "react-context",
  "react-use-effect-event",
  "react-id",
  "react-use-size",
  "react-label",
  "react-use-callback-ref",
  "react-use-layout-effect",
]);

export function bootPrimitiveChunk(id: string) {
  if (
    id
      .replaceAll("\\", "/")
      .split("?")[0]
      ?.endsWith("/apps/admin/src/components/ui/label.tsx")
  )
    return "boot-primitives";
  const match =
    /\/node_modules\/@radix-ui\/([\w-]+)\/dist\/index\.mjs(?:\?|$)/.exec(
      id.replaceAll("\\", "/"),
    );
  return match && bootPrimitives.has(match[1]!) ? "boot-primitives" : null;
}

function collectionFocusChunk(id: string) {
  return /\/node_modules\/@radix-ui\/react-(collection|direction|roving-focus|use-is-hydrated)\/dist\/index\.mjs(?:\?|$)/.test(
    id.replaceAll("\\", "/"),
  )
    ? "collection-focus"
    : null;
}

const isolatedGroups = new Set([
  "boot-common",
  "loading-ui",
  "positioned-labels",
  "entry-controls",
  "office-storage-icons",
  "office-formats",
  // Pagination imports Lucide. Its shared icon factory must stay in boot.
  "display-controls",
  "session-hooks",
  "record-helpers",
  "studio-api",
  "record-list",
]);

// Do not move shared dependencies of the private hooks into their group.
// Otherwise public entries import session code just to render a button.
export const saviaCodeSplitting = {
  groups: [
    {
      name: "ui-base",
      test: (id: string) => adminModuleChunk(id) === "ui-base",
      priority: 1,
      includeDependenciesRecursively: true,
    },
    {
      name: (id: string) => {
        const group = adminModuleChunk(id);
        return group && isolatedGroups.has(group)
          ? group
          : (privateContextChunk(id) ??
              collectionFocusChunk(id) ??
              bootPrimitiveChunk(id));
      },
      includeDependenciesRecursively: false,
    },
    {
      name: (id: string) => {
        const group = adminModuleChunk(id);
        if (group && (isolatedGroups.has(group) || group === "ui-base"))
          return null;
        return group ?? saviaManualChunk(id) ?? null;
      },
      includeDependenciesRecursively: true,
    },
  ],
};

// These static imports already travel together on the records screen.
// Leave the configurable copies lazy, including aliases resolved by Vite.
const pagesIcons = new Set([
  "bookmark",
  "folder-plus",
  "info",
  "play",
  "upload",
]);
const loadingIcons = new Set([
  "arrow-left",
  "arrow-right",
  "bell",
  "building-2",
  "circle-alert",
  // The header always shows the guide button, even outside a records list.
  "circle-question-mark",
  "download",
  "loader-circle",
]);
const listIcons = new Set([
  "arrow-down-a-z",
  "boxes",
  "check",
  "circle-check",
  "ellipsis",
  "file-spreadsheet",
  "paperclip",
  "save",
  "table-2",
  "users",
]);

export function saviaManualChunk(id: string): string | undefined {
  const normalized = id.replaceAll("\0", "").replaceAll("\\", "/");
  // Shared by optional catalogs and eager brand icons. Keep this factory out
  // of the extension host when manual chunks collect transitive dependencies.
  if (normalized.endsWith("/compact-brand-icon.ts")) return "icons";
  // Keep Vite's shared dynamic-import helper out of the optional host.
  if (normalized.includes("vite/preload-helper"))
    return "modulepreload-polyfill";
  const clean = normalized.split("?")[0]!;
  const lastNodeModules = clean.lastIndexOf("/node_modules/");
  if (lastNodeModules === -1) return undefined;
  const pkgPath = clean.slice(lastNodeModules + "/node_modules/".length);
  if (pkgPath.startsWith("jsonexport/dist/")) return "csv-encoder";
  const icon = /^lucide-react\/dist\/esm\/icons\/([\w-]+)\.mjs$/.exec(pkgPath);
  if (
    icon &&
    !normalized.includes("?") &&
    (icon[1] === "arrow-up" || icon[1] === "arrow-down")
  )
    return "sort-arrows";
  if (icon && !normalized.includes("?") && loadingIcons.has(icon[1]!))
    return "loading-ui";
  if (icon && !normalized.includes("?") && listIcons.has(icon[1]!))
    return "list-icons";
  if (icon && !normalized.includes("?") && pagesIcons.has(icon[1]!))
    return "pages-icons";
  // The extension host lives in a separate document. Do not pull its
  // services into the shared app vendor chunk or offline shell.
  if (
    pkgPath.startsWith("@codingame/") ||
    pkgPath.startsWith("@vscode/") ||
    pkgPath === "vscode-oniguruma" ||
    pkgPath.startsWith("vscode-oniguruma/") ||
    pkgPath === "vscode-textmate" ||
    pkgPath.startsWith("vscode-textmate/")
  )
    return "plugin-editor-vendor";
  if (
    pkgPath.startsWith("lucide-react/dist/esm/icons/") ||
    pkgPath.startsWith("@thesvg/react/dist/")
  )
    return undefined;
  if (
    pkgPath === "lucide-react" ||
    pkgPath.startsWith("lucide-react/") ||
    pkgPath.startsWith("@thesvg/") ||
    pkgPath === "lucide" ||
    pkgPath.startsWith("lucide/")
  )
    return "icons";
  // Public bootstrap needs React before it knows whether a router is needed.
  if (
    pkgPath === "react-router" ||
    pkgPath.startsWith("react-router/") ||
    pkgPath === "react-router-dom" ||
    pkgPath.startsWith("react-router-dom/")
  )
    return "router-vendor";
  if (
    pkgPath === "react" ||
    pkgPath.startsWith("react/") ||
    pkgPath === "react-dom" ||
    pkgPath.startsWith("react-dom/") ||
    pkgPath === "scheduler" ||
    pkgPath.startsWith("scheduler/")
  )
    return "react-vendor";
  if (
    pkgPath.startsWith("@tanstack/react-query/") ||
    /^@tanstack\/query-core\/build\/modern\/(?:queryClient|queryCache|mutationCache)\.js$/.test(
      pkgPath,
    )
  )
    return "query-vendor";
  // Let optional controls, drag sensors and distinct tailwind-merge versions
  // follow their consumers. A shared UI chunk forces them all into boot.
  return undefined;
}
