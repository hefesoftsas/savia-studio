import type { SidebarNavigationItemId } from "@/api/user-preferences-client";
import {
  blockKey,
  navigationBlockForItem,
  type SidebarNavigationLayout,
} from "./sidebar-navigation-layout";

export function parseSidebarBlockSortableId(id: string): string | null {
  return id.startsWith("sidebar-block:")
    ? id.slice("sidebar-block:".length)
    : null;
}

export function sidebarSectionEndDropId(): string {
  return "sidebar-section-end";
}

export function resolveSidebarDropTarget(
  layout: SidebarNavigationLayout,
  activeId: SidebarNavigationItemId,
  overId: string,
): { blockId: string; index: number } | null {
  const sourceBlock = navigationBlockForItem(layout, activeId);
  if (!sourceBlock) return null;
  const sourceKey = blockKey(sourceBlock);

  if (overId.startsWith("sidebar-section:")) {
    const targetBlockId = overId.slice("sidebar-section:".length);
    const targetItems =
      layout.blocks.find((block) => blockKey(block) === targetBlockId)?.items ??
      [];
    return { blockId: targetBlockId, index: targetItems.length };
  }

  const overItemId = overId as SidebarNavigationItemId;
  const targetBlock = navigationBlockForItem(layout, overItemId);
  if (!targetBlock) return null;
  const targetBlockId = blockKey(targetBlock);
  const targetIndex = targetBlock.items.indexOf(overItemId);
  if (targetIndex < 0) return null;

  const sourceIndex = sourceBlock.items.indexOf(activeId);
  const adjustedIndex =
    sourceKey === targetBlockId && sourceIndex < targetIndex
      ? targetIndex - 1
      : targetIndex;
  return { blockId: targetBlockId, index: adjustedIndex };
}

export function resolveSectionDropTarget(
  layout: SidebarNavigationLayout,
  activeSectionBlockId: string,
  overId: string,
): { beforeBlockId: string | null } | null {
  if (overId === sidebarSectionEndDropId()) {
    return { beforeBlockId: null };
  }

  const overBlockId = parseSidebarBlockSortableId(overId);
  if (overBlockId) {
    if (overBlockId === activeSectionBlockId) return null;
    return { beforeBlockId: overBlockId };
  }

  if (overId.startsWith("sidebar-section:")) {
    const blockId = overId.slice("sidebar-section:".length);
    if (blockId === activeSectionBlockId) return null;
    return { beforeBlockId: blockId };
  }

  const itemBlock = navigationBlockForItem(
    layout,
    overId as SidebarNavigationItemId,
  );
  if (!itemBlock) return null;
  const blockId = blockKey(itemBlock);
  if (blockId === activeSectionBlockId) return null;
  return { beforeBlockId: blockId };
}

export function moveSidebarSection(
  layout: SidebarNavigationLayout,
  sectionBlockId: string,
  beforeBlockId?: string,
): SidebarNavigationLayout {
  const sourceIndex = layout.blocks.findIndex(
    (block) => blockKey(block) === sectionBlockId,
  );
  if (sourceIndex < 0) return layout;
  const moving = layout.blocks[sourceIndex];
  const rest = layout.blocks.filter((_, index) => index !== sourceIndex);
  let insertAt = rest.length;
  if (beforeBlockId) {
    const targetIndex = rest.findIndex(
      (block) => blockKey(block) === beforeBlockId,
    );
    insertAt = targetIndex < 0 ? rest.length : targetIndex;
  }
  const blocks = [...rest];
  blocks.splice(insertAt, 0, moving);
  return { ...layout, version: 2, blocks };
}

export type SidebarDragState = {
  activeDragId: SidebarNavigationItemId | null;
  activeDragSectionId: string | null;
  dropTarget: ReturnType<typeof resolveSidebarDropTarget>;
  sectionDropTarget: ReturnType<typeof resolveSectionDropTarget>;
};

export type SidebarDragOptions = {
  layout: SidebarNavigationLayout;
  saving: boolean;
  setState: (state: SidebarDragState | null) => void;
  layoutForSave: () => SidebarNavigationLayout;
  persistLayout: (layout: SidebarNavigationLayout) => void;
  moveItem: (
    id: SidebarNavigationItemId,
    blockId: string,
    index: number,
  ) => void;
};

type Identifier = { id: string | number };
type Drag = { active: Identifier; over?: Identifier | null };

// Render-only item IDs come from the visible menu. Commit against the saved
// layout so temporarily unavailable plugins keep their positions.
export function sidebarDragEvents({
  layout,
  saving,
  setState,
  layoutForSave,
  persistLayout,
  moveItem,
}: SidebarDragOptions) {
  function stateFor({ active, over }: Drag): SidebarDragState {
    const id = String(active.id);
    const section = parseSidebarBlockSortableId(id);
    const item = section ? null : (id as SidebarNavigationItemId);
    const target =
      !saving && over && String(over.id) !== id ? String(over.id) : null;
    return {
      activeDragSectionId: section,
      activeDragId: item,
      dropTarget:
        item && target ? resolveSidebarDropTarget(layout, item, target) : null,
      sectionDropTarget:
        section && target
          ? resolveSectionDropTarget(layout, section, target)
          : null,
    };
  }
  return {
    onDragStart({ active }: Drag) {
      if (!saving) setState(stateFor({ active }));
    },
    onDragOver(event: Drag) {
      setState(stateFor(event));
    },
    onDragCancel() {
      setState(null);
    },
    onDragEnd(event: Drag) {
      setState(null);
      // Recompute on release. The last drag-over can belong to a previous row.
      const {
        activeDragSectionId,
        activeDragId,
        sectionDropTarget,
        dropTarget,
      } = stateFor(event);
      if (activeDragSectionId && sectionDropTarget) {
        persistLayout(
          moveSidebarSection(
            layoutForSave(),
            activeDragSectionId,
            sectionDropTarget.beforeBlockId ?? undefined,
          ),
        );
      } else if (activeDragId && dropTarget) {
        moveItem(activeDragId, dropTarget.blockId, dropTarget.index);
      }
    },
  };
}
