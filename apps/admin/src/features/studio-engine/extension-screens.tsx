import {
  resolveLocalizedContent,
  type PluginLocale,
} from "@savia/studio-shared/plugin-localization";
import {
  releaseCatalog,
  type ExtensionScreenContribution,
} from "@savia/release-catalog";
import {
  createPluginApi,
  type PluginApi,
  type PluginHostRequest,
} from "@savia/studio-shared/plugin-api";

export type { ExtensionScreenContribution } from "@savia/release-catalog";

export type ExtensionScreenInstallation = {
  manifest: { id: string };
  builtIn: boolean;
  installed: { enabled: boolean; version?: string } | null;
};

export type StoreScreenDeclaration = {
  lookupFields?: string[];
  offline?: boolean;
  object: string;
  view: string;
  hidden?: boolean;
};

export type StoreScreenInstallation = ExtensionScreenInstallation & {
  store?: boolean;
  screens?: StoreScreenDeclaration[];
  hasSettings?: boolean;
};

export type StoreScreenContribution = {
  extensionId: string;
  object: string;
  view: string;
  hidden: boolean;
  offline?: boolean;
};

/** Pantallas declaradas por plugins del store activos en el tenant. */
export function storeScreenContributions(
  extensions: readonly StoreScreenInstallation[] | undefined,
): StoreScreenContribution[] {
  if (!Array.isArray(extensions)) return [];
  const contributions: StoreScreenContribution[] = [];
  for (const entry of extensions) {
    if (!entry.store || entry.builtIn || entry.installed?.enabled !== true)
      continue;
    for (const screen of entry.screens ?? []) {
      // A named screen may share a collection without owning its records view.
      if ("path" in screen || !screen.object) continue;
      contributions.push({
        extensionId: entry.manifest.id,
        object: screen.object,
        view: screen.view || "records",
        hidden: screen.hidden === true,
        ...(screen.offline === true ? { offline: true } : {}),
      });
    }
  }
  return contributions;
}

export function storeScreenFor(
  object: string,
  view: string,
  extensions: readonly StoreScreenInstallation[] | undefined,
): StoreScreenContribution | undefined {
  return storeScreenContributions(extensions).find(
    (screen) => screen.object === object && screen.view === view,
  );
}

export function isStorePluginScreen(
  object: string,
  extensions: readonly StoreScreenInstallation[] | undefined,
): boolean {
  return storeScreenContributions(extensions).some(
    (screen) => screen.object === object,
  );
}

export function storeScreenDefaultHidden(
  object: string,
  extensions: readonly StoreScreenInstallation[] | undefined,
): boolean {
  const match = storeScreenContributions(extensions).find(
    (screen) => screen.object === object,
  );
  return match?.hidden === true;
}

const extensionScreens: readonly ExtensionScreenContribution[] =
  releaseCatalog.extensionScreens;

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

export function extensionScreenFor(
  object: string,
  view: string,
): ExtensionScreenContribution | undefined {
  return extensionScreens.find(
    (screen) => screen.object === object && screen.view === view,
  );
}

export function isExtensionScreenEnabled(
  screen: ExtensionScreenContribution | undefined,
  extensions: readonly ExtensionScreenInstallation[] | undefined,
): screen is ExtensionScreenContribution {
  if (!screen || !extensions) return false;
  return extensions.some(
    (entry) =>
      entry.manifest.id === screen.extensionId &&
      (entry.builtIn || entry.installed?.enabled === true),
  );
}

export function isPluginScreen(object: string): boolean {
  return extensionScreens.some((screen) => screen.object === object);
}

export function extensionScreenContribution(
  object: string,
  view: string = "records",
): ExtensionScreenContribution | undefined {
  return extensionScreens.find(
    (screen) => screen.object === object && screen.view === view,
  );
}

export function extensionScreenDefaultHidden(object: string): boolean {
  const match = extensionScreens.find((screen) => screen.object === object);
  return match?.hidden === true;
}

/** Translate only unchanged built-in labels, preserving user-renamed screens. */
export function localizedExtensionObjectLabel(
  name: string,
  label: string,
  locale: PluginLocale,
): string {
  const requirement = releaseCatalog.extensionObjectRequirements.find(
    (item) => item.object.name === name,
  );
  if (!requirement || requirement.object.label !== label) return label;
  const manifest = releaseCatalog.extensionRegistry.get(
    requirement.id,
  )?.manifest;
  return manifest
    ? resolveLocalizedContent(label, manifest.labels, locale)
    : label;
}

/** Only active installed plugin declarations expose configurable field bindings. */
export function pluginLookupFields(
  object: string,
  extensions: readonly StoreScreenInstallation[] | undefined,
): string[] {
  return [
    ...new Set(
      (extensions ?? [])
        .filter((e) => e.installed?.enabled === true)
        .flatMap((e) =>
          (e.screens ?? [])
            .filter((s) => s.object === object)
            .flatMap((s) => s.lookupFields ?? []),
        ),
    ),
  ];
}
