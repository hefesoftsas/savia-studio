import { expect, it } from "vitest";
import { makeConfig } from "@savia/studio-shared/metadata";
import type { ExtensionObjectRequirement } from "@savia/studio-shared/extension-package";
import { extensionObjectProvisioningState } from "../src/extension-object-requirements";

const requirement: ExtensionObjectRequirement = {
  id: "custom.records",
  object: {
    name: "case_records",
    label: "Case records",
    description: "",
    config: makeConfig({
      title: { type: "Textbox", label: "Title", required: true },
      summary: { type: "Textarea", label: "Summary" },
    }),
  },
  requiredFields: {
    title: { types: ["Textbox"], required: true },
    summary: { types: ["Textarea"] },
  },
};
const original = makeConfig({
  title: { type: "Textbox", label: "Custom title", required: true },
});
it("checks the post-upgrade schema without changing the existing collection", () => {
  for (const source of [original, JSON.stringify(original)]) {
    expect(extensionObjectProvisioningState(source, requirement)).toEqual({
      compatible: true,
      optionalFieldAdditions: ["summary"],
    });
  }
  expect(Object.keys(original.fields)).toEqual(["title"]);
  expect(
    extensionObjectProvisioningState(requirement.object.config, requirement),
  ).toEqual({
    compatible: true,
    optionalFieldAdditions: [],
  });
});
it("rejects conflicting existing types and missing mandatory fields", () => {
  for (const source of [
    makeConfig({}),
    makeConfig({
      ...original.fields,
      summary: { type: "Textbox", label: "Wrong type" },
    }),
    { fields: [] },
    "{",
  ]) {
    expect(extensionObjectProvisioningState(source, requirement)).toEqual({
      compatible: false,
      optionalFieldAdditions: [],
    });
  }
});
