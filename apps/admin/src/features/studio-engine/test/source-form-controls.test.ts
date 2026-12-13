import { afterEach, expect, it, vi } from "vitest";
import {
  FormColumnPicker,
  FormLabelsEditor,
  CollectionOptionsEditor,
  prepareSourceFormControls,
} from "../source-form-controls";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("prepares the source form controls together only when speculative loading is allowed", () => {
  const loads = [
    FormColumnPicker,
    FormLabelsEditor,
    CollectionOptionsEditor,
  ].map((control) =>
    vi.spyOn(control, "preload").mockRejectedValue(new Error("offline")),
  );
  for (const navigator of [
    { onLine: false },
    { onLine: true, connection: { saveData: true } },
    { onLine: true, connection: { effectiveType: "2g" } },
  ]) {
    vi.stubGlobal("navigator", navigator);
    prepareSourceFormControls();
  }
  for (const load of loads) expect(load).not.toHaveBeenCalled();
  vi.stubGlobal("navigator", { onLine: true });
  prepareSourceFormControls();
  for (const load of loads) expect(load).toHaveBeenCalledOnce();
});
