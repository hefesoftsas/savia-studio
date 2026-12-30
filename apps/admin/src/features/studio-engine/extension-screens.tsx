export { localizedExtensionObjectLabel } from "./extension-object-labels";
import { releaseUi } from "../release-ui";
import type { ExtensionScreenContribution } from "@savia/release-catalog";
export type { ExtensionScreenContribution } from "@savia/release-catalog";

export type ExtensionScreenInstallation = {
  manifest: { id: string };
  builtIn: boolean;
  installed: { enabled: boolean; version?: string } | null;
};

export type StoreScreenDeclaration = {
  lookupFields?: string[];
  offline?: boolean;
  fallback?: boolean;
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
  fallback?: boolean;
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
        ...(screen.fallback === true ? { fallback: true } : {}),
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
  const matching = storeScreenContributions(extensions).filter(
    (screen) => screen.object === object && screen.view === view,
  );
  return matching.find((screen) => !screen.fallback) ?? matching[0];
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
  const match =
    storeScreenFor(object, "records", extensions) ??
    storeScreenContributions(extensions).find(
      (screen) => screen.object === object,
    );
  return match?.hidden === true;
}

const extensionScreens: readonly ExtensionScreenContribution[] =
  releaseUi.extensionScreens;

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
