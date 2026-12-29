import { expect, it, vi } from "vitest";
import { pageActionLoaders } from "./page-actions";

it("keeps the index and readers cold and prepares only creation for editors", async () => {
  const create = vi.fn(async () => "menu");
  const remove = vi.fn(async () => "dialog");
  const actions = pageActionLoaders(create, remove);
  actions.prepare(undefined);
  actions.prepare("reader");
  expect(create).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();

  actions.prepare("editor");
  actions.prepare("editor");
  expect(create).toHaveBeenCalledTimes(1);
  expect(remove).not.toHaveBeenCalled();
  expect(await actions.loadCreateMenu()).toBe("menu");
});

it("uses the open document's components after a deployment retires both URLs", async () => {
  let retired = false;
  const fetchCode = vi.fn(async (name: string) => {
    if (retired)
      throw new TypeError("Failed to fetch dynamically imported module");
    return name;
  });
  const actions = pageActionLoaders(
    () => fetchCode("menu"),
    () => fetchCode("dialog"),
  );
  actions.prepare("owner");
  retired = true;
  actions.prepareDelete();
  expect(await actions.loadCreateMenu()).toBe("menu");
  expect(await actions.loadDeleteDialog()).toBe("dialog");
  expect(fetchCode).toHaveBeenCalledTimes(2);
});

it("shares in-flight imports and retries a failed preparation on demand", async () => {
  const load = vi.fn(async () => "dialog");
  load.mockRejectedValueOnce(new Error("Offline"));
  const actions = pageActionLoaders(async () => "menu", load);
  actions.prepare("owner");
  const pending = actions.loadDeleteDialog();
  expect(actions.loadDeleteDialog()).toBe(pending);
  await expect(pending).rejects.toThrow("Offline");
  expect(await actions.loadDeleteDialog()).toBe("dialog");
  expect(load).toHaveBeenCalledTimes(2);
});
