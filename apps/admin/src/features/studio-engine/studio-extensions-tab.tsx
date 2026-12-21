import SolutionManager from "./solution-manager";

const noop = () => {};

export default function StudioExtensionsTab({
  onChanged = noop,
}: {
  onChanged?: () => void | Promise<unknown>;
}) {
  return <SolutionManager onChanged={onChanged} />;
}
