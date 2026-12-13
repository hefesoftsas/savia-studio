import { describe, expect, it } from "vitest";
import { LUCIDE_ICON_IDS } from "../src/lucide-icon-ids";
import {
  screenNavigationIconSchema,
  screenNavigationSectionSchema,
} from "../src/screen-navigation";
import {
  isScreenNavigationIcon,
  isScreenNavigationSection,
  screenNavigationSections,
} from "../src/screen-navigation-values";

describe("navigation guards used before loading the editor", () => {
  const otherValues = [
    undefined,
    null,
    {},
    123,
    "",
    " house",
    "../bad",
    "constructor",
    "toString",
    "a".repeat(81),
    "OPERATION",
    "house",
  ];
  it("matches icon validation across the entire Lucide catalog and invalid inputs", () => {
    const values = [...LUCIDE_ICON_IDS, ...otherValues];
    expect(values.filter(isScreenNavigationIcon)).toEqual(
      values.filter(
        (value) => screenNavigationIconSchema.safeParse(value).success,
      ),
    );
  });
  it("matches section validation", () => {
    for (const value of [...screenNavigationSections, ...otherValues]) {
      expect(isScreenNavigationSection(value)).toBe(
        screenNavigationSectionSchema.safeParse(value).success,
      );
    }
  });
});
