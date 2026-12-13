import { expect, it, vi } from "vitest";
import { mergeMessages } from "./merge-messages";
import { getMessages } from "./locales";

vi.mock("./merge-messages", async (importOriginal) => {
  const original = await importOriginal<typeof import("./merge-messages")>();
  return { mergeMessages: vi.fn(original.mergeMessages) };
});

it("initializes each requested dictionary once without preparing other languages", () => {
  expect(mergeMessages).not.toHaveBeenCalled();
  const first = getMessages("pt");
  expect(first.ra.action.save).toBe("Salvar");
  expect(mergeMessages).toHaveBeenCalledTimes(1);
  expect(getMessages("es").ra.action.save).toBe("Guardar");
  expect(getMessages("pt")).toBe(first);
  expect(mergeMessages).toHaveBeenCalledTimes(2);
});
