import { describe, expect, it } from "vitest";
import { pluginScreenKey } from "@savia/studio-shared/plugin-screens";
import {
  defaultSidebarNavigationLayout,
  parseSidebarNavigationLayout,
} from "./contracts";

describe("sidebar navigation item validation", () => {
  it("accepts persisted tenant items for named plugin screens", () => {
    const layout = defaultSidebarNavigationLayout();
    const operation = layout.blocks.find(
      (block) => block.kind === "builtin" && block.id === "operation",
    );
    if (!operation) throw new Error("Default operation section is missing");
    operation.items.push(`page:42:${pluginScreenKey("acme.claims", "board")}`);

    expect(parseSidebarNavigationLayout(layout)).toEqual(layout);
  });

  it("continues rejecting malformed plugin route item keys", () => {
    const layout = defaultSidebarNavigationLayout();
    const operation = layout.blocks.find(
      (block) => block.kind === "builtin" && block.id === "operation",
    );
    if (!operation) throw new Error("Default operation section is missing");
    operation.items.push("page:42:plugin:acme.claims:../board");

    expect(() => parseSidebarNavigationLayout(layout)).toThrow(
      "Sidebar navigation item is invalid",
    );
  });
});
