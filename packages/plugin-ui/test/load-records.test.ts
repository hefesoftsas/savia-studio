import type { PluginApi } from "@savia/studio-shared/plugin-api";
import { expect, it, vi } from "vitest";
import { loadRecords } from "../src/data";

function source(total: number) {
  const list = vi.fn(async ({ page }: { page: number }) => ({
    total,
    data: [{ id: String(page) }],
  }));
  const collection = () => ({ describe: async () => ({}), list });
  return { list, api: { collections: { collection } } as unknown as PluginApi };
}

it("keeps the default page limit and allows an explicit full read", async () => {
  const { list, api } = source(101);
  await expect(loadRecords(api, "items")).rejects.toThrow("10.000");
  expect(list).toHaveBeenCalledTimes(100);
  const rows = await loadRecords(api, "items", { allPages: true });
  expect(rows).toHaveLength(101);
  expect(rows.at(-1)?.id).toBe("101");
});

it("stops a full read immediately when the host returns an invalid total", async () => {
  const { list, api } = source(Infinity);
  await expect(loadRecords(api, "items", { allPages: true })).rejects.toThrow();
  expect(list).toHaveBeenCalledOnce();
});

it("uses local records by default and honors an explicit server read", async () => {
  const server = source(1);
  const local = source(1);
  const api = {
    ...server.api,
    localRecords: local.api.collections,
  } as unknown as PluginApi;
  await loadRecords(api, "items");
  expect(local.list).toHaveBeenCalledOnce();
  expect(server.list).not.toHaveBeenCalled();
  await loadRecords(api, "items", { preferServerReads: true });
  expect(server.list).toHaveBeenCalledOnce();
  expect(local.list).toHaveBeenCalledOnce();
});
