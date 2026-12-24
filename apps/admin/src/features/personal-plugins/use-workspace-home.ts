import { useWorkspaceOptionAvailability } from "@/features/workspace-options/workspace-option-availability";
import { workspaceScreenVisible } from "./screens";

// All home links are also prefetch targets on keyboard focus.
export function useWorkspaceHome() {
  const options = useWorkspaceOptionAvailability();
  return workspaceScreenVisible(
    "my-day",
    options?.data,
    options?.lastConfirmedData,
  )
    ? "/my-day"
    : "/account";
}
