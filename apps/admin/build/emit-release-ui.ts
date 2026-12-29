import { releaseUi } from "../src/features/release-ui";

// Compiled screens, result renderers and widgets contain functions. Keep the
// original module intact whenever any host has such a contribution.
export function dataOnlyReleaseUi(ui: typeof releaseUi) {
  if (
    ui.extensionScreens.length ||
    ui.extensionWidgets.length ||
    ui.extensionResultRenderers.length
  )
    return null;
  return {
    extensionScreens: [],
    extensionWidgets: [],
    extensionResultRenderers: [],
    objectLabels: ui.objectLabels,
  };
}

if (import.meta.main)
  process.stdout.write(JSON.stringify(dataOnlyReleaseUi(releaseUi)));
