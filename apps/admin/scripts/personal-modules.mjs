import { buildWorkspaceModule } from "./build-workspace-module.mjs";

import { readFileSync, readdirSync } from "node:fs";
const source = new URL("../workspace-modules/", import.meta.url);
const catalog = Object.fromEntries(
  readdirSync(source, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => {
      const descriptor = JSON.parse(
        readFileSync(new URL(name + "/module.json", source), "utf8"),
      );
      if (
        descriptor.id !== "custom.personal-" + name ||
        !/^[a-z][a-z0-9-]*$/.test(name) ||
        !/^\d+\.\d+\.\d+$/.test(descriptor.version)
      )
        throw new Error("Invalid module registration " + name);
      return [name, descriptor];
    }),
);
export const shared = [
  "@/api/pages-read-cache",
  "@/features/assistant/assistant-context",
  "@/features/workspace-options/workspace-option-availability",
  "react",
  "react/jsx-runtime",
  "react-router-dom",
  // Published My Day and Bookings modules still request useTranslate.
  // The host resolves this namespace only for releases that declare it.
  "ra-core",
  "@tanstack/react-query",
  "@/auth/logout-progress",
  "@/auth/session-scope",
  "@/api/api-client",
  "@/i18n/core",
  "@/realtime/use-realtime-refresh",
  "@/features/tenants/use-current-tenant",
  "@/features/tenants/tenant-scope-boundary",
  "@/features/studio-engine/custom-plugin-frame",
  "@/features/assistant/assistant-conversation",
  "@/features/assistant/use-assistant-threads",
  "@/pwa/share-target",
  "@/components/ui/tooltip",
  "@/features/office/office-api",
];
export const modules = catalog;
export async function buildPersonalModule(id) {
  const { files, imports, inputs } = await buildWorkspaceModule({
    entry: readFileSync(new URL(id + "/entry.ts", source), "utf8"),
    shared,
  });
  return {
    files,
    inputs,
    manifest: {
      ...catalog[id],
      apiVersion: 1,
      imports,
      assets: files.map(({ name, sha256 }) => ({ name, sha256 })),
    },
  };
}
