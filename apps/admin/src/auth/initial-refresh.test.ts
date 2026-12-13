import { afterEach, expect, it, vi } from "vitest";

const prepare = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("./default-admin-session", () => ({
  prepareDefaultAdminSession: prepare,
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
  prepare.mockClear();
  history.replaceState({}, "", "/");
});

it.each([
  "/register",
  "/public/forms/demo",
  "/auth/callback",
  "/auth/reset-password",
])("does not start a private refresh on %s", async (path) => {
  history.replaceState({}, "", path);
  await (
    await import("./initial-refresh")
  ).initialRefresh;
  expect(prepare).not.toHaveBeenCalled();
});

it("skips the offline home entry", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  await (
    await import("./initial-refresh")
  ).initialRefresh;
  expect(prepare).not.toHaveBeenCalled();
});

it("leaves rejected sessions to normal recovery without an unhandled rejection", async () => {
  prepare.mockRejectedValueOnce(new Error("expired"));
  await expect(
    (await import("./initial-refresh")).initialRefresh,
  ).resolves.toBeUndefined();
  expect(prepare).toHaveBeenCalledOnce();
});
