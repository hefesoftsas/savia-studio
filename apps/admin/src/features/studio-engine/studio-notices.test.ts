import { afterEach, expect, it, vi } from "vitest";
import { rotateSessionScope } from "@/auth/session-generation";
import { toast } from "./studio-notices";

afterEach(() => {
  vi.doUnmock("@/components/admin/toast");
  vi.restoreAllMocks();
});

it("discards a pending notice when the signed-in account changes", async () => {
  const success = vi.fn();
  vi.doMock("@/components/admin/toast", () => ({ toast: { success } }));
  toast.success("Saved by the previous user");
  rotateSessionScope("principal-change");
  await vi.dynamicImportSettled();
  expect(success).not.toHaveBeenCalled();
  toast.success("Saved by this user");
  await vi.dynamicImportSettled();
  expect(success).toHaveBeenCalledExactlyOnceWith("Saved by this user");
});

it("keeps the current save error and recovery steps visible if the renderer is offline", async () => {
  const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
  vi.doMock("@/components/admin/toast", () => {
    throw new TypeError("offline");
  });
  toast.error("Discarded notice");
  rotateSessionScope("logout");
  await vi.dynamicImportSettled();
  expect(alert).not.toHaveBeenCalled();
  toast.error("Could not save", {
    description: "Reconnect before trying again.",
  });
  await vi.dynamicImportSettled();
  expect(alert).toHaveBeenCalledExactlyOnceWith(
    "Could not save\nReconnect before trying again.",
  );
});
