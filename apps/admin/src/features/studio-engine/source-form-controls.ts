import { preloadablePage } from "@/preloadable-page";
import { canPreloadRoutes } from "@/route-preload";

export const FormColumnPicker = preloadablePage(async () => ({
  default: (await import("./form-layout-picker")).FormColumnPicker,
}));
export const FormLabelsEditor = preloadablePage(async () => ({
  default: (await import("./form-labels-editor")).FormLabelsEditor,
}));
export const CollectionOptionsEditor = preloadablePage(async () => ({
  default: (await import("./collection-options-editor"))
    .CollectionOptionsEditor,
}));

// Load code only. The catalog query runs when the authorized editor mounts.
export function prepareSourceFormControls() {
  if (!canPreloadRoutes()) return;
  void Promise.all([
    FormColumnPicker.preload(),
    FormLabelsEditor.preload(),
    CollectionOptionsEditor.preload(),
  ]).catch(() => undefined);
}
