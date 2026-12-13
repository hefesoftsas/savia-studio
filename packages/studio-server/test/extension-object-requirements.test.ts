import { expect, it } from "vitest";
import type { ExtensionObjectRequirement } from "@savia/studio-shared/extension-package";
import { extensionObjectProvisioningState } from "../src/extension-object-requirements";

const field = { type: "Textbox", label: "Reference", config: {} } as const;
const required = { ...field, required: true };
const requirement: ExtensionObjectRequirement = {
  id: "custom.orders",
  object: {
    name: "orders",
    label: "Orders",
    description: "Orders",
    config: {
      version: 2,
      fields: { reference: required, notes: field },
      fieldOrder: ["reference", "notes"],
    },
  },
  requiredFields: {
    reference: { types: ["Textbox"], required: true },
    notes: { types: ["Textbox"] },
  },
};

it("checks the contract against the optional fields that an upgrade will install", () => {
  const config = { fields: { reference: required } };
  expect(
    extensionObjectProvisioningState(JSON.stringify(config), requirement),
  ).toEqual({
    compatible: true,
    optionalFieldAdditions: ["notes"],
  });
  expect(config.fields).not.toHaveProperty("notes");
});

it("rejects missing required fields, wrong types and malformed saved schemas", () => {
  for (const config of [
    { fields: {} },
    { fields: { reference: field } },
    { fields: { reference: required, notes: { ...field, type: "Number" } } },
    { fields: [] },
    "malformed",
  ])
    expect(extensionObjectProvisioningState(config, requirement)).toEqual({
      compatible: false,
      optionalFieldAdditions: [],
    });
});
