import { useMemo, useRef } from "react";
import type { PluginLocale } from "@savia/studio-shared/plugin-localization";
import type { ExtensionScreenContribution } from "@savia/release-catalog";
import {
  createPluginApi,
  type PluginApi,
  type PluginHostRequest,
} from "@savia/studio-shared/plugin-api";

export function extensionApiFor(
  screen: ExtensionScreenContribution,
  request: PluginHostRequest,
  getLocale?: () => PluginLocale,
): PluginApi {
  return createPluginApi({
    extensionId: screen.extensionId,
    request,
    getLocale,
  });
}

// A bundled extension can keep the scoped API across language changes.
// Its parent rechecks installation on every render, including during import.
export default function CompiledExtensionScreen({
  screen,
  request,
  locale,
}: {
  screen: ExtensionScreenContribution;
  request: PluginHostRequest;
  locale: PluginLocale;
}) {
  const currentLocale = useRef(locale);
  currentLocale.current = locale;
  const savia = useMemo(
    () => extensionApiFor(screen, request, () => currentLocale.current),
    [screen.extensionId, request],
  );
  const Screen = screen.Screen;
  return <Screen savia={savia} />;
}
