import { publicQuoteNavigation } from "@savia/release-catalog/sidebar-presets";
import { preloadablePage } from "@/preloadable-page";
import { getStudioRuntime } from "./runtime";

// Keep the plugin screen visible while the host loads publication controls.
// Only registered quote screens with a live transport need the dialog.
const ManagerAction = preloadablePage(
  () => import("./public-quote-action"),
).withPlaceholder(() => null);
type Entry = { pluginId: string; path?: string; object?: string };
type Collection = { name: string; label: string };

export function publicQuoteTarget(
  entry: Entry,
  objects: readonly Collection[],
) {
  const registration = publicQuoteNavigation.find(
    (item) => item.pluginId === entry.pluginId,
  );
  if (!registration) return;
  if (
    entry.path !== undefined &&
    !registration.screenPaths.includes(entry.path)
  )
    return;
  for (const name of registration.objects) {
    if (entry.path === undefined && name !== entry.object) continue;
    const match = objects.find((object) => object.name === name);
    if (match) return match;
  }
}

/** The host owns publication and management. The plugin never receives a bearer link. */
export function PublicQuoteLauncher({
  entry,
  objects,
}: {
  entry: Entry;
  objects: readonly Collection[];
}) {
  const target = publicQuoteTarget(entry, objects);
  const runtime = getStudioRuntime();
  const tenantId = runtime.tenantId;
  if (!target || !tenantId || !runtime.publicFormTransport) return null;
  return (
    <ManagerAction
      key={[tenantId, target.name, runtime.sessionGeneration].join(":")}
      target={target}
      tenantId={tenantId}
    />
  );
}
