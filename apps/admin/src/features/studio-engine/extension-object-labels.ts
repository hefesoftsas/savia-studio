import {
  resolveLocalizedContent,
  type PluginLocale,
} from "@savia/studio-shared/plugin-localization";
import { releaseUi } from "../release-ui";

/** Translate only unchanged built-in labels, preserving user-renamed screens. */
export function localizedExtensionObjectLabel(
  name: string,
  label: string,
  locale: PluginLocale,
): string {
  const item = releaseUi.objectLabels.find((item) => item.name === name);
  return item?.label === label
    ? resolveLocalizedContent(label, item.labels, locale)
    : label;
}
