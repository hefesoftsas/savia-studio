import { expect, it } from "vitest";
import { createStudioQueryClient } from "../studio-query-cache";
import { previewCell, publishSavedRow } from "../record-save-preview";

const original = {
  id: "1",
  name: "Before",
  created_at: "",
  updated_at: "",
  _version: 2,
};
const saved = { ...original, name: "After", internal: "private", _version: 3 };

it("limits a draft to already visible cells of the edited row version", () => {
  const preview = {
    id: "1",
    version: 2,
    fields: { name: "Draft", internal: "private" },
  };
  expect(previewCell(original, "name", preview)).toBe("Draft");
  expect(previewCell(original, "internal", preview)).toBeUndefined();
  expect(previewCell({ ...original, id: "2" }, "name", preview)).toBe("Before");
  expect(previewCell(saved, "name", preview)).toBe("After");
});

it("publishes a confirmed edit without widening projections or reverting newer reads", () => {
  const client = createStudioQueryClient();
  const list = ["projects", "getList", { page: 1 }];
  const other = ["clients", "getList", { page: 1 }];
  const open = ["open-record", "projects", "1"];
  const detail = ["record-detail", "projects", "1", 1];
  const newer = { ...original, name: "Another edit", _version: 4 };
  client.setQueryData(list, { data: [original], total: 9 });
  client.setQueryData(other, { data: [original] });
  client.setQueryData(open, { data: newer });
  client.setQueryData(detail, { data: { record: original, relations: [] } });
  publishSavedRow(client, "projects", original, saved);
  const projected = { ...original, name: "After", _version: 3 };
  expect(client.getQueryData(list)).toEqual({ data: [projected], total: 9 });
  expect(client.getQueryData(other)).toEqual({ data: [original] });
  expect(client.getQueryData(open)).toEqual({ data: newer });
  expect(client.getQueryData(detail)).toEqual({
    data: { record: projected, relations: [] },
  });
  client.clear();
  publishSavedRow(client, "projects", original, saved);
  expect(client.getQueryCache().getAll()).toHaveLength(0);
});
