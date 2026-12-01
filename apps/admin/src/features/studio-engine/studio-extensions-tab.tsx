import PluginStoreManager from "./plugin-store";
import SolutionManager from "./solution-manager";
import { getStudioRuntime } from "./runtime";

const noop = () => {};

export default function StudioExtensionsTab({
  onChanged = noop,
}: {
  onChanged?: () => void | Promise<unknown>;
}) {
  return (
    <>
      <SolutionManager onChanged={onChanged} />
      <PluginStoreManager
        key={getStudioRuntime().tenantId}
        hideBundledPlugins
        onChanged={onChanged}
      />
    </>
  );
}
