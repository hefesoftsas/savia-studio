import { expect, it } from "vitest";
import { makeConfig } from "../src/metadata";
import { storeJsonSchema } from "../src/plugin-store";

const collection = {
  name: "service_visits",
  label: "Visits",
  description: "",
  config: makeConfig({
    summary: { type: "Textbox", label: "Summary" },
    deadline: { type: "DateControl", label: "Deadline" },
    resolved: { type: "Toggle", label: "Resolved" },
    asset: {
      type: "Dropdown",
      label: "Asset",
      options: [],
      config: { relation: "assets" },
    },
  }),
};
const parent = {
  name: "assets",
  label: "Assets",
  description: "",
  config: makeConfig({ name: { type: "Textbox", label: "Name" } }),
};
const task = {
  titleField: "summary",
  dueField: "deadline",
  completedField: "resolved",
  timeZone: "America/Bogota",
  completion: "toggle",
  parent: { collection: "assets", field: "asset" },
};
const store = {
  format: "savia.store",
  formatVersion: 1,
  collections: [{ object: collection }, { object: parent }],
  screens: [
    { object: collection.name, dayTask: task },
    { object: parent.name },
  ],
};

it("accepts typed task contributions and optional read-only declarations", () => {
  expect(storeJsonSchema.safeParse(store).success).toBe(true);
  const {
    completion: _completion,
    parent: _parent,
    timeZone: _zone,
    ...readOnly
  } = task;
  expect(
    storeJsonSchema.safeParse({
      ...store,
      screens: [{ object: collection.name, dayTask: readOnly }],
    }).success,
  ).toBe(true);
});

it.each([
  { ...task, dueField: "summary" },
  { ...task, completedField: "missing" },
  { ...task, timeZone: "Invalid/Zone" },
  { ...task, timeZone: "+01:00" },
  { ...task, parent: { collection: "outside", field: "asset" } },
  { ...task, parent: { collection: "assets", field: "summary" } },
  { ...task, completion: "arbitrary" },
])("rejects invalid task metadata %j", (dayTask) => {
  expect(
    storeJsonSchema.safeParse({
      ...store,
      screens: [{ object: collection.name, dayTask }, { object: parent.name }],
    }).success,
  ).toBe(false);
});

it("rejects completion on a read-only field and undeclared collections", () => {
  const readonly = structuredClone(collection);
  readonly.config.fields.resolved.readOnly = true;
  expect(
    storeJsonSchema.safeParse({
      ...store,
      collections: [{ object: readonly }, { object: parent }],
    }).success,
  ).toBe(false);
  expect(
    storeJsonSchema.safeParse({
      ...store,
      screens: [{ object: "unowned", dayTask: task }],
    }).success,
  ).toBe(false);
});
