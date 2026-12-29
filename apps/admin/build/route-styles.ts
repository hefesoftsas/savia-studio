import type { Plugin } from "vite";

// Keep only the utility classes used by the shell and the everyday lists in
// the first sheet. All other feature code imports the same deferred sheet.
// The same set of paths controls scanning and linking, including new features.
const primary = new Set([
  "studio",
  "tenant-pages-search",
  "workspace-options",
  "personal-plugins",
  "savia-flows",
]);
const shared = new Set([
  "office-suite/office-suite-page.tsx",
  "office-suite/storage-provider-icon.tsx",
  "pages/page-listing.tsx",
  "pages/page-search-results.tsx",
  "pages/pages-options.tsx",
  "pages/pages-page.tsx",
  "pages/pages-sidebar.tsx",
  "studio-engine/app.tsx",
  "studio-engine/compiled-extension-screen.tsx",
  "studio-engine/crm-provider.tsx",
  "studio-engine/extension-screens.tsx",
  "studio-engine/field-value-display.tsx",
  "studio-engine/lucide-lookup-icon.tsx",
  "studio-engine/pending-record-attachments.tsx",
  "studio-engine/public-quote-action.tsx",
  "studio-engine/public-quote-launcher.tsx",
  "studio-engine/mobile-record-list.tsx",
  "studio-engine/record-action-buttons.tsx",
  "studio-engine/record-actions.tsx",
  "studio-engine/record-edit-conflict.tsx",
  "studio-engine/record-editor-surface.tsx",
  "studio-engine/record-history-settings.tsx",
  "studio-engine/record-origin-links.tsx",
  "studio-engine/records-command-toolbar.tsx",
  "studio-engine/records-filters-panel.tsx",
  "studio-engine/records.tsx",
  "studio-engine/retained-list-results.tsx",
  "studio-engine/rich-text-field.tsx",
  "studio-engine/studio-drawer.tsx",
  "studio-engine/studio-help-tooltip.tsx",
  "studio-engine/studio-realtime.tsx",
  "studio-engine/studio-notices.tsx",
  "assistant/active-screen-context.tsx",
  "assistant/assistant-bar.tsx",
  "assistant/assistant-context.tsx",
  "bookings/booking-sign-in-recovery.tsx",
  // These shell hosts render no styled controls. Their deferred children
  // retain their own feature styles.
  "companion/meeting-host.tsx",
  "webmcp/bridge.tsx",
  "notifications/notification-bell.tsx",
  "notifications/collection-follow.tsx",
  // Availability is consumed by the shell, and renders no styled controls.
  "office-settings/office-availability.tsx",
  "savia-request/request-boundary.tsx",
  "tenant-branding/tenant-branding-provider.tsx",
  "tenants/index.tsx",
  "tenants/tenant-scope-boundary.tsx",
]);

export function routeStyles(): Plugin {
  return {
    name: "savia-route-styles",
    enforce: "pre",
    apply: "build",
    transform(code, id) {
      const file = id.replaceAll("\\", "/").split("?")[0]!;
      if (file.endsWith("/apps/admin/src/styles/globals.css")) {
        return code.replace(
          '@import "tailwindcss";',
          [
            '@import "tailwindcss" source(none);',
            '@source "../*.{ts,tsx}";',
            '@source "../{api,auth,components,consent,hooks,i18n,lib,local-data,offline,pwa,queries,realtime}/**/*.{ts,tsx}";',
            '@source "../features/{' +
              [...primary].join(",") +
              '}/**/*.{ts,tsx}";',
            '@source "../features/**/*.ts";',
            '@source not "../**/*.test.{ts,tsx}";',
            ...[...shared].map((name) => '@source "../features/' + name + '";'),
          ].join("\n"),
        );
      }
      const match = /\/apps\/admin\/src\/features\/(([^/]+)\/.*\.tsx)$/.exec(
        file,
      );
      // Stylesheets stay mounted after navigation. All deferred screens must
      // share Tailwind's ordering so a late base utility cannot hide the shell.
      if (match && !primary.has(match[2]!) && !shared.has(match[1]!))
        return 'import "@/styles/feature-utilities.css";\n' + code;
    },
  };
}
