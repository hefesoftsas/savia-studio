import type { ReactNode, ComponentProps, CSSProperties } from "react";
import { sidebarSectionEndDropId } from "./sidebar-navigation-layout";
import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

// The visibility control is only rendered in organizer mode.
export { Switch } from "@/components/ui/switch";

export type FrameProps = Pick<
  ComponentProps<typeof DndContext>,
  "onDragStart" | "onDragEnd" | "onDragCancel" | "onDragOver"
> & {
  items: string[];
  endZone: ReactNode;
  endActive: boolean;
  overlay: ReactNode;
  children: ReactNode;
};
export function Frame({
  children,
  items,
  endZone,
  endActive,
  overlay,
  ...events
}: FrameProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 180, tolerance: 5 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  return (
    <DndContext
      {...events}
      collisionDetection={closestCenter}
      sensors={sensors}
    >
      <Menu items={items}>
        {children}
        {endZone && (
          <SidebarSectionEndDropZone active={endActive}>
            {endZone}
          </SidebarSectionEndDropZone>
        )}
      </Menu>
      <DragOverlay dropAnimation={null}>{overlay}</DragOverlay>
    </DndContext>
  );
}
export function Menu({
  items,
  children,
}: {
  items: string[];
  children: ReactNode;
}) {
  return (
    <SortableContext items={items} strategy={verticalListSortingStrategy}>
      {children}
    </SortableContext>
  );
}
export type DragBindings = {
  ref?: (node: HTMLElement | null) => void;
  style?: CSSProperties;
  handle?: ComponentProps<"button">;
  dropRef?: (node: HTMLElement | null) => void;
  isOver?: boolean;
};
type SortableProps = {
  id: string;
  saving: boolean;
  children: (bindings: DragBindings) => ReactNode;
};
function useDragBindings(
  id: string,
  saving: boolean,
  opacity: number,
): DragBindings {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled: saving });
  return {
    ref: setNodeRef,
    handle: { ...attributes, ...listeners },
    style: {
      transform: CSS.Transform.toString(transform),
      transition,
      opacity: isDragging ? opacity : undefined,
    },
  };
}
export function Section({
  id,
  blockId,
  saving,
  children,
}: SortableProps & { blockId: string }) {
  const bindings = useDragBindings(id, saving, 0.45);
  const { setNodeRef, isOver } = useDroppable({
    id: `sidebar-section:${blockId}`,
  });
  return children({ ...bindings, dropRef: setNodeRef, isOver });
}
export function Item({ id, saving, children }: SortableProps) {
  return children(useDragBindings(id, saving, 0.35));
}

function SidebarSectionEndDropZone({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: sidebarSectionEndDropId(),
  });
  const highlighted = active || isOver;
  return (
    <div
      ref={setNodeRef}
      className={`mx-2 min-h-6 rounded-md transition-colors ${
        highlighted ? "bg-primary/5 ring-1 ring-primary/30" : ""
      }`}
    >
      {highlighted ? <div className="px-1 py-1">{children}</div> : null}
    </div>
  );
}
