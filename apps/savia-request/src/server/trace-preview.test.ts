import { expect, it } from "vitest";
import { readPreview } from "./trace-preview";
import { responsePreview } from "./response-preview";
import type { Trace } from "./types";
function trace(): Trace {
  return { name: "test", durationMs: 0, status: "success" };
}
it("limits media by type, signature, size and known secrets", async () => {
  for (const [body, valid] of [
    ["%PDF-sample", true],
    ["wrong", false],
    ["%PDF-private", false],
    ["%PDF-" + "x".repeat(131072), false],
  ] as const) {
    const step = trace();
    await readPreview(
      new Response(body, { headers: { "content-type": "application/pdf" } }),
      step,
      ["private"],
    );
    expect(Boolean(step.media)).toBe(valid);
  }
});
it("omits sensitive source text and masks common credential fields", async () => {
  const step = trace();
  const raw = await readPreview(
    new Response("<data><token>value</token></data>", {
      headers: { "content-type": "application/xml" },
    }),
    step,
    [],
  );
  expect(step.textPreview).toBeUndefined();
  expect(responsePreview(raw, [])).toEqual({ data: { token: "[oculto]" } });
  expect(
    responsePreview('{"apiKey":"private","key":"Bearer abc"}', []),
  ).toEqual({ apiKey: "[oculto]", key: "Bearer [oculto]" });
});
it("cancels oversized bodies", async () => {
  await expect(
    readPreview(new Response(new Uint8Array(2000001)), trace(), []),
  ).rejects.toThrow(/demasiado grande/);
});
