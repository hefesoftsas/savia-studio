import {
  useLayoutEffect,
  useSyncExternalStore,
  type ComponentType,
} from "react";
import { useSessionGeneration } from "@/auth/session-scope";
import { useSessionReadsPaused } from "@/auth/logout-progress";
import { useWorkspaceOptionAvailability } from "@/features/workspace-options/workspace-option-availability";
import type { MeetingRoom } from "./meeting-room";

// Only this slot lives in the shell. The personal module supplies its UI and
// capture engine on demand, and navigation within this workspace keeps them alive.
type Attached = {
  room: MeetingRoom;
  Dock: ComponentType<{ room: MeetingRoom }>;
};
export function createMeetingSlot() {
  let attached: Attached | null = null;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((fn) => fn());
  return {
    snapshot: () => attached,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    attach: (next: Attached) => {
      if (attached) return;
      attached = next;
      notify();
    },
    clear: () => {
      const previous = attached;
      attached = null;
      previous?.room.reset();
      if (previous) notify();
    },
  };
}
export type MeetingSlot = ReturnType<typeof createMeetingSlot>;

export function MeetingHost({
  slot,
  tenantId,
}: {
  slot?: MeetingSlot;
  tenantId: number | null;
}) {
  return slot ? <ScopedHost slot={slot} tenantId={tenantId} /> : null;
}
function ScopedHost({
  slot,
  tenantId,
}: {
  slot: MeetingSlot;
  tenantId: number | null;
}) {
  const generation = useSessionGeneration();
  const availability = useWorkspaceOptionAvailability();
  const paused =
    useSessionReadsPaused() ||
    availability?.data?.["companion-recordings"] === false;
  const attached = useSyncExternalStore(
    slot.subscribe,
    slot.snapshot,
    slot.snapshot,
  );
  useLayoutEffect(() => {
    if (paused) slot.clear();
    window.addEventListener("savia:active-tenant-changed", slot.clear);
    return () => {
      window.removeEventListener("savia:active-tenant-changed", slot.clear);
      slot.clear();
    };
  }, [slot, tenantId, generation, paused]);
  if (paused || !attached) return null;
  return <attached.Dock room={attached.room} />;
}
