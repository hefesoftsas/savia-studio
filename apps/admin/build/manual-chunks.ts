// Keep common controls independent of private hooks. Group small modules
// already used together so opening a workspace needs fewer requests.
const adminChunks = new Map([
  ["features/workspace-options/messages.ts", "workspace-registry"],
  ["components/tour/tour-messages.ts", "entry-controls"],
  ["features/studio-engine/studio-help-tooltip.tsx", "positioned-labels"],
  ["features/studio-engine/connector-action-presets.ts", "studio-api"],
  ["features/workspace-catalog/capabilities.ts", "record-helpers"],
  ["components/admin/use-loading-delay.ts", "ui-base"],
  ["hooks/use-mobile.ts", "ui-base"],
  ["hooks/create-media-query-hook.ts", "ui-base"],
  // Public quotes and the private header share the same guide button.
  // Keep auth and workspace hooks out of public visits.
  ["components/tour/guided-tour.tsx", "boot-primitives"],
  ["pwa/use-pwa-install-action.ts", "boot-primitives"],
  ["offline/connectivity-status.ts", "ui-base"],
  ["features/tenants/local-studio-workspace.ts", "session-hooks"],
  ["features/studio/studio-route.ts", "session-hooks"],
  ["features/workspace-catalog/metadata.ts", "session-hooks"],
  ["features/studio-engine/runtime.ts", "studio-api"],
  ["features/personal-plugins/screens.ts", "workspace-registry"],
  ["features/personal-plugins/module-loader.ts", "workspace-registry"],

  ["features/pages/home-messages.ts", "pages-home"],
  ["features/pages/index-client.ts", "pages-home"],
  ["features/pages/page-actions.ts", "pages-home"],
  ["features/pages/page-events.ts", "pages-home"],
  ["features/pages/page-listing.tsx", "pages-home"],
  ["features/tenant-pages-search/messages.ts", "pages-home"],
  ["components/ui/checkbox.tsx", "list-checkbox"],
  ["i18n/locales/shell-ui.ts", "boot-primitives"],
  ["features/pages/use-pages-index.ts", "pages-home"],
  // The home action menu is used only by the page route. Keep it out of
  // the sidebar's shared pages-home group.
  ["features/pages/pages-page.tsx", "pages-page"],
  ["features/pages/pages-options.tsx", "pages-page"],
  // The sidebar also loads on My Day. Keep the Pages route and search out of
  // its startup graph while sharing the index and navigation helpers.
  ["features/pages/pages-sidebar.tsx", "pages-home"],
  ["features/tenant-pages-search/retire-local-search-cache.ts", "pages-page"],
  ["features/office-suite/storage-provider-icon.tsx", "office-storage-icons"],
  ["features/office/new-office-file.ts", "office-formats"],
  ["features/office/office-api.ts", "office-formats"],
  ["features/office-suite/messages.ts", "office-formats"],
  // The history client calls the same transport as the records list.
  // Keep history UI, the replica and the Studio runtime outside this group.
  ["features/studio-engine/api.ts", "studio-api"],
  ["features/studio-engine/record-path.ts", "studio-api"],
  ["features/studio-engine/record-history-client.ts", "studio-api"],
  // The Studio list includes both sets of captions on first render.
  ["i18n/locales/record-list.ts", "record-list"],
  ["features/studio-engine/record-action-values.ts", "record-list"],
  ["i18n/locales/studio-screen-actions.ts", "record-list"],
  ["features/studio-engine/collection-capabilities.ts", "record-helpers"],
  ["features/studio-engine/table-scroll.ts", "record-helpers"],
  ["components/ui/button.tsx", "ui-base"],
  // Public forms and private lists both use these controls. Bundle the
  // React-only hooks here to avoid a separate request at the end of a
  // cold Studio list load. Keep private session dependencies out.
  ["hooks/use-retry-blocked.ts", "entry-controls"],
  ["features/studio-engine/use-debounced-search.ts", "entry-controls"],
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
  ["components/ui/table.tsx", "loading-ui"],
  ["i18n/locales/background-refresh.ts", "loading-ui"],
  ["i18n/locales/skeletons.ts", "loading-ui"],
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
  ["api/embedded-transport.ts", "session-hooks"],
  ["api/transport-path.ts", "session-hooks"],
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
  // Retry entries must remain separate from the normal Pages chunks. Vite
  // instantiates these query variants separately after a failed import.
  if (id.endsWith("?pages-retry")) return undefined;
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
  // The shell reads registry values and record contracts. Plugin execution
  // belongs with its screens and widgets, so leave it to the bundler.
  if (
    /\/packages\/studio-shared\/src\/(extension-registry-view|record-runtime|solution-version)\.ts$/.test(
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
    /\/packages\/studio-shared\/src\/(canonical-json|record-table-columns|field-label-values|map-location-value)\.ts$/.test(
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
  if (
    /\/packages\/tenant-host\/src\/(?:admin-resume|bookings-route|tenant-slug|loading|tenant-host)\.(?:ts|mjs)$/.test(
      clean,
    )
  )
    return "tenant-host";
  if (
    /\/packages\/studio-shared\/src\/(?:plugin-locale-react|plugin-localization)\.tsx?$/.test(
      clean,
    )
  )
    return "ui-base";
  if (
    /\/packages\/studio-shared\/src\/(?:request-timeout|retry-after)\.ts$/.test(
      clean,
    )
  )
    return "http-common";
  if (clean.endsWith("/packages/studio-shared/src/plugin-screens.ts"))
    return "tenant-host";
  // Release catalogs can contain optional plugin schemas and implementations.
  // Let the bundler place them with their consumers, outside the eager
  // workspace registry used by navigation.
  const root = "/apps/admin/src/";
  const start = clean.lastIndexOf(root);
  return start === -1
    ? undefined
    : adminChunks.get(clean.slice(start + root.length));
}

// The private session hooks already import these React Admin contexts. Keep public
// i18n and store hooks, optional controllers and editors out of this group.
const publicContexts = new Set([
  "i18n/I18nContext.js",
  "i18n/substituteTokens.js",
  "i18n/useI18nProvider.js",
  "i18n/useLocale.js",
  "i18n/useLocaleState.js",
  "i18n/useSetLocale.js",
  "i18n/useTranslate.js",
  "i18n/useTranslateChoice.js",
  "store/StoreContext.js",
  "store/StoreContextProvider.js",
  "store/memoryStore.js",
  "store/useStore.js",
  "store/useStoreContext.js",
  "util/useEvent.js",
]);
const privateContexts = new Set([
  "auth/AuthContext.js",
  "auth/LogoutOnMount.js",
  "auth/WithPermissions.js",
  "auth/convertLegacyAuthProvider.js",
  "auth/types.js",
  "auth/useAuthProvider.js",
  "auth/useAuthState.js",
  "auth/useAuthenticated.js",
  "auth/useCanAccess.js",
  "auth/useCanAccessResources.js",
  "auth/useGetIdentity.js",
  "auth/useHandleAuthCallback.js",
  "auth/useLogout.js",
  "auth/useLogoutIfAccessDenied.js",
  "auth/usePermissions.js",
  "controller/record/RecordContext.js",
  "controller/record/useRecordContext.js",
  "core/CoreAdminContext.js",
  "core/CoreAdminRoutes.js",
  "core/CoreAdminUI.js",
  "core/DefaultTitleContext.js",
  "core/HasDashboardContext.js",
  "core/NavigateToFirstResource.js",
  "core/ResourceContext.js",
  "core/ResourceContextProvider.js",
  "core/ResourceDefinitionContext.js",
  "core/useConfigureAdminRouterFromChildren.js",
  "core/useFirstResourceWithListAccess.js",
  "core/useResourceContext.js",
  "core/useResourceDefinitionContext.js",
  "core/useResourceDefinitions.js",
  "dataProvider/DataProviderContext.js",
  "dataProvider/convertLegacyDataProvider.js",
  "dataProvider/dataFetchActions.js",
  "dataProvider/defaultDataProvider.js",
  "dataProvider/undo/AddUndoableMutationContext.js",
  "dataProvider/undo/TakeUndoableMutationContext.js",
  "dataProvider/undo/UndoableMutationsContextProvider.js",
  "dataProvider/undo/useTakeUndoableMutation.js",
  "i18n/I18nContextProvider.js",
  "i18n/Translate.js",
  "notification/AddNotificationContext.js",
  "notification/CloseNotificationContext.js",
  "notification/NotificationContext.js",
  "notification/NotificationContextProvider.js",
  "notification/useAddNotificationContext.js",
  "notification/useNotificationContext.js",
  "notification/useNotify.js",
  "preferences/PreferencesEditorContext.js",
  "preferences/PreferencesEditorContextProvider.js",
  "routing/AdminRouter.js",
  "routing/BasenameContext.js",
  "routing/BasenameContextProvider.js",
  "routing/LinkBase.js",
  "routing/Navigate.js",
  "routing/RouterProviderContext.js",
  "routing/adapters/reactRouterProvider.js",
  "routing/useBasename.js",
  "routing/useCreatePath.js",
  "routing/useLocation.js",
  "routing/useNavigate.js",
  "routing/useRedirect.js",
  "routing/useResetErrorBoundaryOnLocationChange.js",
  "routing/useScrollToTop.js",
  "store/useResetStore.js",
  "util/Ready.js",
  "util/hooks.js",
  "util/warning.js",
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
  "react-dialog",
  "react-focus-scope",
  "react-focus-guards",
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
      name: "equality",
      test: (id: string) =>
        id.replaceAll("\\", "/").endsWith("/node_modules/lodash/isEqual.js"),
      priority: 2,
      includeDependenciesRecursively: true,
    },
    {
      name: (id: string) => {
        const group =
          adminModuleChunk(id) ??
          privateContextChunk(id) ??
          collectionFocusChunk(id) ??
          bootPrimitiveChunk(id) ??
          saviaManualChunk(id);
        if (group === "list-checkbox") return "display-controls";
        if (group === "icons") return "ui-base";
        if (group === "pages-icons") return "pages-home";
        if (group === "loading-ui") return "boot-primitives";
        if (group === "entry-controls") return "boot-primitives";
        return group ?? null;
      },
      includeDependenciesRecursively: false,
    },
  ],
};

// These static imports already travel together on the records screen.
// Leave the configurable copies lazy, including aliases resolved by Vite.
const pagesIcons = new Set(["bookmark", "folder-plus", "info"]);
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
  "file-up",
  "panel-left-close",
  "arrow-down-a-z",
  "boxes",
  "circle-check",
  "file-spreadsheet",
  "minus",
  "table-2",
  "users",
]);

const deferredQuery = new Set([
  "index.js",
  "hydration.js",
  "queriesObserver.js",
  "streamedQuery.js",
  "useQueries.js",
  "HydrationBoundary.js",
  "infiniteQueryOptions.js",
  "mutationOptions.js",
  "queryOptions.js",
  "useIsFetching.js",
  "usePrefetchInfiniteQuery.js",
  "usePrefetchQuery.js",
  "useSuspenseInfiniteQuery.js",
  "useSuspenseQueries.js",
  "useSuspenseQuery.js",
]);

export function saviaManualChunk(id: string): string | undefined {
  const normalized = id.replaceAll("\0", "").replaceAll("\\", "/");
  if (normalized === "virtual:savia-workspace-modules")
    return "workspace-registry";
  if (normalized.includes("savia-router-core")) return "router";
  if (
    normalized.includes("vite/modulepreload-polyfill") ||
    normalized.includes("rolldown/runtime")
  )
    return "modulepreload-polyfill";
  // Keep Vite's shared dynamic-import helper out of the optional host.
  if (normalized.includes("vite/preload-helper"))
    return "modulepreload-polyfill";
  const clean = normalized.split("?")[0]!;
  const lastNodeModules = clean.lastIndexOf("/node_modules/");
  if (lastNodeModules === -1) return undefined;
  const pkgPath = clean.slice(lastNodeModules + "/node_modules/".length);

  if (
    pkgPath.startsWith("ra-core/dist/") &&
    publicContexts.has(pkgPath.slice("ra-core/dist/".length))
  )
    return "ui-base";
  // Scalar pins its own Tailwind merger. Keep that copy with its optional
  // consumer instead of adding a second merger to the shell.
  if (
    pkgPath.startsWith("tailwind-merge/") &&
    /\/\.(?:bun|pnpm)\/tailwind-merge@3\.5\.0[^/]*\/node_modules\/tailwind-merge\//.test(
      clean,
    )
  )
    return undefined;
  if (
    /^(?:tailwind-merge|class-variance-authority|clsx|@radix-ui\/react-(?:slot|compose-refs))\//.test(
      pkgPath,
    )
  )
    return "ui-base";
  if (
    /^lodash\/(?:debounce|isSymbol|now|_trimmedEndIndex|_baseTrim|toNumber)\.js$/.test(
      pkgPath,
    ) ||
    pkgPath.endsWith("react-error-boundary/dist/react-error-boundary.esm.js")
  )
    return "session-hooks";
  if (
    /^(?:react-remove-scroll(?:-bar)?|use-callback-ref|use-sidecar|aria-hidden|react-style-singleton|get-nonce|tslib)\//.test(
      pkgPath,
    )
  )
    return "boot-primitives";
  if (
    !normalized.includes("?") &&
    /^@thesvg\/react\/dist\/(google-calendar|google-meet|jitsi|microsoft-outlook|microsoft-teams|zoom)\.js$/.test(
      pkgPath,
    )
  )
    return "meeting-icons";
  if (pkgPath.startsWith("@radix-ui/react-checkbox/")) return "list-checkbox";
  if (pkgPath.startsWith("jsonexport/dist/")) return "csv-encoder";
  const icon = /^lucide-react\/dist\/esm\/icons\/([\w-]+)\.mjs$/.exec(pkgPath);
  if (
    icon &&
    !normalized.includes("?") &&
    (icon[1] === "arrow-up" || icon[1] === "arrow-down")
  )
    return "icons";
  if (icon && !normalized.includes("?") && loadingIcons.has(icon[1]!))
    return "loading-ui";
  if (
    icon &&
    !normalized.includes("?") &&
    [
      "arrow-up-right",
      "check",
      "copy",
      "ellipsis",
      "paperclip",
      "pencil",
      "play",
      "save",
      "share-2",
      "upload",
    ].includes(icon[1]!)
  )
    return "icons";
  // The shell uses these small navigation icons together. Keep configurable
  // icon imports independent so the icon picker can still load them on demand.
  if (
    icon &&
    !normalized.includes("?") &&
    [
      "audio-lines",
      "bot",
      "calendar-days",
      "chevron-down",
      "chevron-left",
      "chevron-right",
      "chevron-up",
      "database",
      "eye",
      "file-text",
      "folder",
      "folder-open",
      "globe",
      "pause",
      "puzzle",
      "plus",
      "refresh-cw",
      "rotate-ccw-clock",
      "search",
      "trash-2",
      "x",
    ].includes(icon[1]!)
  )
    return "icons";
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
    pkgPath.startsWith("@tanstack/query-core/")
  ) {
    const file = pkgPath.split("/").at(-1);
    if (file && !deferredQuery.has(file)) return "query-vendor";
  }
  // Let optional controls, drag sensors and distinct tailwind-merge versions
  // follow their consumers. A shared UI chunk forces them all into boot.
  return undefined;
}
