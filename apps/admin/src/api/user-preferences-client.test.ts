import { describe, expect, it, vi } from "vitest";
import type { ApiClient } from "./api-client";
import { UserPreferencesClient } from "./user-preferences-client";
import { rotateSessionScope } from "@/auth/session-scope";
import type { MyDayWidgetsLayout } from "@savia/studio-shared/my-day-widgets";

const layout: MyDayWidgetsLayout = {
  version: 1,
  widgets: [{ id: "agenda", kind: "agenda" }],
};
const updated: MyDayWidgetsLayout = { version: 1, widgets: [] };

describe("My Day layout preload", () => {
  it("shares an early layout request with the first page read only", async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce({ data: layout })
      .mockResolvedValue({ data: updated });
    const client = new UserPreferencesClient({ get } as unknown as ApiClient);
    client.prefetchMyDayWidgets();
    client.prefetchMyDayWidgets();
    expect(get).toHaveBeenCalledTimes(1);
    await expect(client.getMyDayWidgets()).resolves.toEqual(layout);
    expect(get).toHaveBeenCalledTimes(1);
    await expect(client.getMyDayWidgets()).resolves.toEqual(updated);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("ignores a prefetched layout after the signed-in principal changes", async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce({ data: layout })
      .mockResolvedValue({ data: updated });
    const client = new UserPreferencesClient({ get } as unknown as ApiClient);
    client.prefetchMyDayWidgets();
    rotateSessionScope("principal-change");
    await expect(client.getMyDayWidgets()).resolves.toEqual(updated);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("rereads the backend after a layout write", async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce({ data: layout })
      .mockResolvedValue({ data: updated });
    const put = vi.fn().mockResolvedValue({ data: updated });
    const client = new UserPreferencesClient({
      get,
      put,
    } as unknown as ApiClient);
    client.prefetchMyDayWidgets();
    await expect(client.saveMyDayWidgets(updated)).resolves.toEqual(updated);
    await expect(client.getMyDayWidgets()).resolves.toEqual(updated);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("does not start a preload after the mounted page asks for the layout", async () => {
    const get = vi.fn().mockResolvedValue({ data: layout });
    const client = new UserPreferencesClient({ get } as unknown as ApiClient);
    const page = client.getMyDayWidgets();
    client.prefetchMyDayWidgets();
    await expect(page).resolves.toEqual(layout);
    expect(get).toHaveBeenCalledTimes(1);
  });
});
