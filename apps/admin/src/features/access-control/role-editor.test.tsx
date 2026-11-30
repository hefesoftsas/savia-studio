import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { expect, it, vi, afterEach } from "vitest";
import { useState } from "react";
import {
  accessPredicateSchema,
  type AccessPredicate,
} from "@savia/studio-shared/access-control";
import { PredicateEditor } from "./grant-editor";
import { RoleEditor } from "./role-editor";
afterEach(cleanup);
it("keeps the draft after a revision conflict", async () => {
  render(
    <RoleEditor
      scope="tenant:101"
      revision={1}
      catalog={[]}
      onSave={vi
        .fn()
        .mockRejectedValue(
          new Error("Permissions changed; reload before saving"),
        )}
    />,
  );
  fireEvent.change(screen.getByLabelText("Role name"), {
    target: { value: "claims" },
  });
  fireEvent.change(screen.getByLabelText("Display name"), {
    target: { value: "Claims reviewer" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save role" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("changed");
  expect(screen.getByLabelText("Display name")).toHaveValue("Claims reviewer");
});
it("does not save an incomplete OR condition as unrestricted access", async () => {
  const onSave = vi.fn();
  const catalog = [
    {
      resource: "collection:clients",
      label: "Clients",
      fields: ["name"],
      actions: ["read" as const],
      creatorSupported: true,
      fieldTypes: { name: "Textbox" },
      restricted: false,
    },
  ];
  render(
    <RoleEditor
      scope="tenant:101"
      revision={1}
      catalog={catalog}
      onSave={onSave}
    />,
  );
  fireEvent.change(screen.getByLabelText("Role name"), {
    target: { value: "reader" },
  });
  fireEvent.change(screen.getByLabelText("Display name"), {
    target: { value: "Reader" },
  });
  fireEvent.click(screen.getByLabelText("Read"));
  fireEvent.change(screen.getByLabelText("Record scope"), {
    target: { value: "or" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save role" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Complete every record condition",
  );
  expect(onSave).not.toHaveBeenCalled();
});

it.each([
  ["Percentage", "4", 4],
  ["Rating", "0", 0],
  ["Currency", "3.75", 3.75],
] as const)(
  "sends numeric permission literals for %s",
  async (fieldType, input, literal) => {
    const { GrantEditor } = await import("./grant-editor");
    const change = vi.fn();
    render(
      <GrantEditor
        entry={{
          resource: "collection:reviews",
          label: "Reviews",
          fields: ["score"],
          fieldTypes: { score: fieldType },
          actions: ["read"],
          creatorSupported: false,
          restricted: false,
        }}
        grants={[
          {
            resource: "collection:reviews",
            action: "read",
            fields: ["score"],
            predicate: { field: "score", op: "gte", value: { literal: 3 } },
          },
        ]}
        onChange={change}
      />,
    );
    fireEvent.change(screen.getByLabelText("Condition value"), {
      target: { value: input },
    });
    expect(change).toHaveBeenCalledWith([
      expect.objectContaining({
        predicate: { field: "score", op: "gte", value: { literal } },
      }),
    ]);
  },
);

it("keeps an incomplete numeric condition editable and blocks saving it", async () => {
  const onSave = vi.fn().mockResolvedValue({ id: "new-role" });
  render(
    <RoleEditor
      scope="tenant:101"
      revision={1}
      catalog={[
        {
          resource: "collection:reviews",
          label: "Reviews",
          fields: ["score"],
          fieldTypes: { score: "Number" },
          actions: ["read"],
          creatorSupported: false,
          restricted: false,
        },
      ]}
      onSave={onSave}
    />,
  );
  fireEvent.change(screen.getByLabelText("Role name"), {
    target: { value: "reviewer" },
  });
  fireEvent.change(screen.getByLabelText("Display name"), {
    target: { value: "Reviewer" },
  });
  fireEvent.click(screen.getByLabelText("Read"));
  fireEvent.change(screen.getByLabelText("Record scope"), {
    target: { value: "and" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add condition" }));
  for (const field of screen.getAllByLabelText("Condition field")) {
    fireEvent.change(field, { target: { value: "score" } });
  }
  const values = screen.getAllByLabelText("Condition value");
  const value = values[1]!;
  fireEvent.change(values[0]!, { target: { value: "0" } });
  const save = screen.getByRole("button", { name: "Save role" });
  fireEvent.click(save);
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.change(value, { target: { value: "7" } });
  fireEvent.change(value, { target: { value: "" } });
  expect(value).toHaveValue("");
  fireEvent.click(save);
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Complete every record condition",
  );
  expect(onSave).not.toHaveBeenCalled();

  fireEvent.change(value, { target: { value: "-" } });
  expect(value).toHaveValue("-");
  fireEvent.click(save);
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getAllByRole("button", { name: "Remove condition" })[0]!,
  );
  const remaining = screen.getByLabelText("Condition value");
  expect(remaining).toHaveValue("-");
  fireEvent.change(remaining, { target: { value: "-12." } });
  expect(remaining).toHaveValue("-12.");
  fireEvent.click(save);
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.change(remaining, { target: { value: "-12.5" } });
  fireEvent.click(save);
  await vi.waitFor(() =>
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        grants: [
          expect.objectContaining({
            predicate: {
              and: [{ field: "score", op: "eq", value: { literal: -12.5 } }],
            },
          }),
        ],
      }),
      undefined,
    ),
  );
});

it("edits one operand of a saved list without changing its comparison or other operands", () => {
  const initial: AccessPredicate = {
    field: "score",
    op: "in",
    values: [
      { literal: 3 },
      { variable: "tenantId" },
      { literal: 0 },
      { literal: null },
    ],
  };
  const changed = vi.fn();
  function Editor() {
    const [predicate, setPredicate] = useState<AccessPredicate>(initial);
    return (
      <PredicateEditor
        value={predicate}
        onChange={(next) => {
          setPredicate(next);
          changed(next);
        }}
        entry={{
          resource: "collection:reviews",
          label: "Reviews",
          fields: ["score"],
          fieldTypes: { score: "Number" },
          actions: ["read"],
          creatorSupported: false,
          restricted: false,
        }}
      />
    );
  }
  render(<Editor />);
  expect(screen.getByLabelText("Comparison")).toHaveValue("in");
  expect(screen.getByText("Current workspace ID")).toBeVisible();
  expect(screen.getByText("Empty value")).toBeVisible();
  expect(screen.getByLabelText("Value 1")).toHaveValue("3");
  expect(screen.getByLabelText("Value 3")).toHaveValue("0");

  fireEvent.change(screen.getByLabelText("Value 1"), {
    target: { value: "-7.5" },
  });
  expect(changed).toHaveBeenLastCalledWith({
    ...initial,
    values: [
      { literal: -7.5 },
      { variable: "tenantId" },
      { literal: 0 },
      { literal: null },
    ],
  });
  expect(screen.getByLabelText("Comparison")).toHaveValue("in");

  fireEvent.click(screen.getByRole("button", { name: "Add value" }));
  expect(screen.getByLabelText("Value 5")).toHaveValue("");
  expect(
    accessPredicateSchema.safeParse(changed.mock.lastCall?.[0]).success,
  ).toBe(false);
  fireEvent.change(screen.getByLabelText("Value 5"), {
    target: { value: "12" },
  });
  fireEvent.click(screen.getAllByRole("button", { name: "Remove value" })[0]!);
  expect(changed).toHaveBeenLastCalledWith({
    ...initial,
    values: [
      { variable: "tenantId" },
      { literal: 0 },
      { literal: null },
      { literal: 12 },
    ],
  });
  expect(
    accessPredicateSchema.safeParse(changed.mock.lastCall?.[0]).success,
  ).toBe(true);

  fireEvent.change(screen.getByLabelText("Comparison"), {
    target: { value: "eq" },
  });
  expect(screen.getByLabelText("Condition value")).toHaveValue("");
  expect(
    accessPredicateSchema.safeParse(changed.mock.lastCall?.[0]).success,
  ).toBe(false);
});

it("edits a saved boolean condition as a boolean", () => {
  const changed = vi.fn();
  render(
    <PredicateEditor
      value={{ field: "active", op: "eq", value: { literal: true } }}
      onChange={changed}
      entry={{
        resource: "collection:reviews",
        label: "Reviews",
        fields: ["active"],
        fieldTypes: { active: "Checkbox" },
        actions: ["read"],
        creatorSupported: false,
        restricted: false,
      }}
    />,
  );
  const field = screen.getByRole("combobox", { name: "Condition value" });
  expect(field).toHaveValue("true");
  fireEvent.change(field, { target: { value: "false" } });
  expect(changed).toHaveBeenCalledWith({
    field: "active",
    op: "eq",
    value: { literal: false },
  });
});

const threshold: AccessPredicate = {
  field: "score",
  op: "gte",
  value: { literal: 5 },
};
const creator: AccessPredicate = {
  field: "$createdBy",
  op: "eq",
  value: { variable: "principalId" },
};
const incompleteCondition: AccessPredicate = {
  field: "",
  op: "eq",
  value: { literal: "" },
};

it.each<{
  condition: AccessPredicate;
  field: string;
  expected: AccessPredicate;
}>([
  {
    condition: threshold,
    field: "previousScore",
    expected: { ...threshold, field: "previousScore" },
  },
  {
    condition: {
      field: "score",
      op: "in",
      values: [{ literal: 0 }, { variable: "tenantId" }, { literal: null }],
    },
    field: "previousScore",
    expected: {
      field: "previousScore",
      op: "in",
      values: [{ literal: 0 }, { variable: "tenantId" }, { literal: null }],
    },
  },
  {
    condition: threshold,
    field: "approved",
    expected: { field: "approved", op: "eq", value: { literal: Number.NaN } },
  },
  {
    condition: threshold,
    field: "",
    expected: incompleteCondition,
  },
])(
  "updates a $condition.op comparison when selecting field $field",
  ({ condition, field, expected }) => {
    const changed = vi.fn();
    render(
      <PredicateEditor
        value={condition}
        onChange={changed}
        entry={{
          resource: "collection:reviews",
          label: "Reviews",
          fields: ["score", "previousScore", "approved"],
          fieldTypes: {
            score: "Number",
            previousScore: "Number",
            approved: "Checkbox",
          },
          actions: ["read"],
          creatorSupported: false,
          restricted: false,
        }}
      />,
    );
    fireEvent.change(screen.getByLabelText("Condition field"), {
      target: { value: field },
    });
    expect(changed).toHaveBeenCalledExactlyOnceWith(expected);
  },
);

it.each<{
  description: string;
  value: AccessPredicate;
  mode: "and" | "or" | "condition";
  expected: AccessPredicate;
}>([
  {
    description: "combining an existing single filter",
    value: threshold,
    mode: "and",
    expected: { and: [threshold] },
  },
  {
    description: "combining the creator filter",
    value: creator,
    mode: "or",
    expected: { or: [creator] },
  },
  {
    description: "switching a group to any conditions",
    value: { and: [threshold, creator] },
    mode: "or",
    expected: { or: [threshold, creator] },
  },
  {
    description: "switching a group to all conditions",
    value: { or: [threshold, creator] },
    mode: "and",
    expected: { and: [threshold, creator] },
  },
  {
    description: "starting a group from all records",
    value: { all: true },
    mode: "or",
    expected: { or: [incompleteCondition] },
  },
  {
    description: "unwrapping a group with one field filter",
    value: { and: [{ or: [threshold] }] },
    mode: "condition",
    expected: threshold,
  },
  {
    description: "replacing a group with multiple filters",
    value: { and: [threshold, creator] },
    mode: "condition",
    expected: incompleteCondition,
  },
  {
    description: "replacing a creator preset with a field filter",
    value: { and: [creator] },
    mode: "condition",
    expected: incompleteCondition,
  },
])(
  "preserves saved conditions while $description",
  ({ value, mode, expected }) => {
    const changed = vi.fn();
    render(
      <PredicateEditor
        value={value}
        onChange={changed}
        entry={{
          resource: "collection:reviews",
          label: "Reviews",
          fields: ["score"],
          fieldTypes: { score: "Number" },
          actions: ["read"],
          creatorSupported: true,
          restricted: false,
        }}
      />,
    );
    fireEvent.change(screen.getAllByLabelText("Record scope")[0]!, {
      target: { value: mode },
    });
    expect(changed).toHaveBeenCalledExactlyOnceWith(expected);
  },
);

it.each([
  { comparison: "eq", expected: { literal: null } },
  { comparison: "gt", expected: { literal: Number.NaN } },
] as const)(
  "switches a single-value membership to $comparison safely",
  ({ comparison, expected }) => {
    const changed = vi.fn();
    render(
      <PredicateEditor
        value={{ field: "score", op: "in", values: [{ literal: null }] }}
        onChange={changed}
        entry={{
          resource: "collection:reviews",
          label: "Reviews",
          fields: ["score"],
          fieldTypes: { score: "Number" },
          actions: ["read"],
          creatorSupported: false,
          restricted: false,
        }}
      />,
    );
    fireEvent.change(screen.getByLabelText("Comparison"), {
      target: { value: comparison },
    });
    expect(changed).toHaveBeenCalledExactlyOnceWith({
      field: "score",
      op: comparison,
      value: expected,
    });
  },
);

it("submits a new role from the header action and normalizes its identifier", async () => {
  const onSave = vi.fn().mockResolvedValue({ id: "new-role" });
  render(
    <>
      <button type="submit" form="access-role-editor">
        Save from header
      </button>
      <RoleEditor scope="tenant:0" revision={1} catalog={[]} onSave={onSave} />
    </>,
  );
  fireEvent.change(screen.getByLabelText("Role name"), {
    target: { value: "Test" },
  });
  fireEvent.change(screen.getByLabelText("Display name"), {
    target: { value: "Test" },
  });
  expect(screen.getByLabelText("Role name")).toHaveValue("test");
  fireEvent.click(screen.getByRole("button", { name: "Save from header" }));
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({ name: "test", label: "Test" }),
    undefined,
  );
});

it("validates role identifiers with the browser's input pattern", () => {
  render(
    <RoleEditor scope="tenant:3" revision={1} catalog={[]} onSave={vi.fn()} />,
  );
  const name = screen.getByLabelText<HTMLInputElement>("Role name");
  fireEvent.change(name, { target: { value: "sales-admin_2" } });
  expect(name.checkValidity()).toBe(true);

  fireEvent.change(name, { target: { value: "sales admin" } });
  expect(name.validity.patternMismatch).toBe(true);
});

it("blocks stale creation and keeps the draft when permissions are reloaded", () => {
  const onSave = vi.fn();
  const { rerender } = render(
    <RoleEditor scope="tenant:3" revision={1} catalog={[]} onSave={onSave} />,
  );
  fireEvent.change(screen.getByLabelText("Role name"), {
    target: { value: "draft" },
  });
  fireEvent.change(screen.getByLabelText("Display name"), {
    target: { value: "Unsaved changes" },
  });
  rerender(
    <RoleEditor scope="tenant:3" revision={2} catalog={[]} onSave={onSave} />,
  );
  expect(screen.getByLabelText("Display name")).toHaveValue("Unsaved changes");
  expect(screen.getByRole("status")).toHaveTextContent(
    "Permissions changed elsewhere",
  );
  const save = screen.getByRole("button", { name: "Save role" });
  expect(save).toBeDisabled();
  fireEvent.submit(save.closest("form")!);
  expect(onSave).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Reload permissions" }));
  expect(screen.getByLabelText("Display name")).toHaveValue("Unsaved changes");
  fireEvent.click(save);
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({
      name: "draft",
      label: "Unsaved changes",
      expectedRevision: 2,
    }),
    undefined,
  );
});

it("does not recreate a role removed in another session", () => {
  const save = vi.fn();
  const { rerender } = render(
    <RoleEditor scope="tenant:3" revision={1} catalog={[]} onSave={save} />,
  );
  fireEvent.change(screen.getByLabelText("Role name"), {
    target: { value: "draft" },
  });
  rerender(
    <RoleEditor
      scope="tenant:3"
      revision={2}
      catalog={[]}
      onSave={save}
      unavailable
    />,
  );
  expect(screen.getByLabelText("Role name")).toHaveValue("draft");
  expect(screen.getByRole("button", { name: "Save role" })).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent("removed");
  expect(save).not.toHaveBeenCalled();
});
