import { releaseCatalog } from "@savia/release-catalog";

// These are the only compiled contributions used by the screen, result and
// widget hosts. Store installations and grants come from the current tenant.
export const releaseUi = {
  extensionScreens: releaseCatalog.extensionScreens,
  extensionWidgets: releaseCatalog.extensionWidgets,
  extensionResultRenderers: releaseCatalog.extensionResultRenderers,
  objectLabels: releaseCatalog.extensionObjectRequirements.map(
    ({ id, object }) => ({
      name: object.name,
      label: object.label,
      labels: releaseCatalog.extensionRegistry.get(id)?.manifest.labels,
    }),
  ),
};
