import { describe, expect, it, vi } from "vitest";
import {
  sidebarDragEvents,
  sidebarSectionEndDropId,
} from "./sidebar-drag-events";
import {
  normalizeSidebarNavigationLayout,
  sidebarBlockSortableId,
} from "./sidebar-navigation-layout";

function fixture(saving = false) {
  const layout = normalizeSidebarNavigationLayout({
    version: 1,
    sections: {
      operation: ["dashboard", "page:7:contacts"],
      productivity: ["my-day", "integrations"],
      administration: [],
      management: [],
    },
  });
  const setState = vi.fn();
  const moveItem = vi.fn();
  const persistLayout = vi.fn();
  const callbacks = sidebarDragEvents({
    layout,
    saving,
    setState,
    moveItem,
    persistLayout,
    layoutForSave: () => ({
      ...layout,
      blocks: layout.blocks.map((block) =>
        block.id === "operation"
          ? { ...block, items: [...block.items, "page:7:hidden"] }
          : block,
      ),
    }),
  });
  return { ...callbacks, setState, moveItem, persistLayout };
}

describe("on-demand sidebar organizer", () => {
  it("uses the release target, even when the previous hover was on a different row", () => {
    const drag = fixture();
    const active = { id: "page:7:contacts" };
    drag.onDragStart({ active });
    drag.onDragOver({ active, over: { id: "integrations" } });
    expect(drag.setState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        activeDragId: active.id,
        dropTarget: { blockId: "productivity", index: 1 },
      }),
    );
    drag.onDragEnd({ active, over: { id: "my-day" } });
    expect(drag.moveItem).toHaveBeenCalledWith(active.id, "productivity", 0);
    expect(drag.persistLayout).not.toHaveBeenCalled();
    expect(drag.setState).toHaveBeenLastCalledWith(null);
  });

  it("preserves temporarily unavailable plugin entries when moving a section", () => {
    const drag = fixture();
    const active = { id: sidebarBlockSortableId("operation") };
    const over = { id: sidebarSectionEndDropId() };
    drag.onDragStart({ active });
    drag.onDragOver({ active, over });
    expect(drag.setState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        activeDragSectionId: "operation",
        sectionDropTarget: { beforeBlockId: null },
      }),
    );
    drag.onDragEnd({ active, over });
    expect(drag.persistLayout).toHaveBeenCalledTimes(1);
    expect(drag.persistLayout.mock.calls[0]![0].blocks.at(-1)).toMatchObject({
      id: "operation",
      items: ["dashboard", "page:7:contacts", "page:7:hidden"],
    });
    expect(drag.moveItem).not.toHaveBeenCalled();
  });

  it("never commits cancelled, self, detached or in-flight drops", () => {
    for (const saving of [true, false]) {
      const drag = fixture(saving);
      const active = { id: "dashboard" };
      drag.onDragStart({ active });
      drag.onDragOver({ active, over: { id: "my-day" } });
      drag.onDragCancel();
      expect(drag.setState).toHaveBeenLastCalledWith(null);
      drag.onDragEnd({ active, over: null });
      drag.onDragEnd({ active, over: active });
      drag.onDragEnd({ active, over: { id: "removed" } });
      if (saving) drag.onDragEnd({ active, over: { id: "my-day" } });
      expect(drag.moveItem).not.toHaveBeenCalled();
      expect(drag.persistLayout).not.toHaveBeenCalled();
    }
  });
});
