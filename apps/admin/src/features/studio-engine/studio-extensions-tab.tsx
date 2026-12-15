import { Link as PluginLink } from "react-router-dom";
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
      <PluginLink
        className="inline-flex text-sm font-medium text-primary hover:underline"
        to={`/plugins?tenantId=${getStudioRuntime().tenantId ?? 0}`}
      >
        Plugins →
      </PluginLink>
    </>
  );
}
