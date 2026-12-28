import { describe, expect, it } from "vitest";
import { gzipSync } from "node:zlib";
import {
  encodePluginFilesJson,
  decodePluginFilesJson,
} from "../src/plugin-file-storage";

function fragments(parts: unknown) {
  return JSON.stringify({
    format: "savia.plugin-files.fragments.gzip.v1",
    data: gzipSync(JSON.stringify(parts)).toString("base64"),
  });
}

describe("plugin file storage", () => {
  it("keeps existing small JSON records readable", async () => {
    const json = JSON.stringify({ "entry.tsx": "export function render() {}" });
    expect(await encodePluginFilesJson(json)).toBe(json);
    expect(await decodePluginFilesJson(json)).toBe(json);
  });
  it("losslessly compresses source-rich records below the D1 row limit", async () => {
    const json = JSON.stringify({
      "entry.tsx": "// código fuente 🪴\n".repeat(150000),
    });
    const stored = await encodePluginFilesJson(json);
    expect(new TextEncoder().encode(stored).length).toBeLessThan(1800000);
    expect(JSON.parse(stored).format).toBe("savia.plugin-files.gzip.v1");
    expect(await decodePluginFilesJson(stored)).toBe(json);
  });
  it("recovers literal fragments and exact repeats in order", async () => {
    const asset = "A+/z12_-".repeat(8192);
    const data = fragments([
      '{"file":"',
      asset,
      '","title":"Mañana 🪴", "copy":"',
      1,
      '"}',
    ]);
    const restored = JSON.parse(await decodePluginFilesJson(data));
    expect(restored.file === asset && restored.copy === asset).toBe(true);
    expect(restored.title).toBe("Mañana 🪴");
  });

  it.each(
    [
      null,
      {},
      [],
      ["literal", 0],
      ["", 1, ""],
      ["", "content", "", 2, ""],
      ["", "content", "", 1.5, ""],
      ["", "content", "", 1, "", 3, ""],
      ["", "content", 1],
      ["", true, ""],
    ].map((data) => ({ data })),
  )("rejects invalid fragment references ($data)", async ({ data }) => {
    await expect(decodePluginFilesJson(fragments(data))).rejects.toThrow(
      /Invalid plugin source/,
    );
  });

  it("checks the UTF-8 expansion budget before joining repeated fragments", async () => {
    const parts: (number | string)[] = [
      '{"entry.tsx":"',
      "🪴".repeat(125_000),
      "",
    ];
    for (let n = 0; n < 64; n++) parts.push(1, "");
    await expect(decodePluginFilesJson(fragments(parts))).rejects.toThrow(
      "Expanded plugin source exceeds",
    );
  });

  it("still rejects oversized data without reusable embedded assets", async () => {
    const data = Buffer.alloc(1_500_000);
    let seed = 4391;
    for (let i = 0; i < data.byteLength; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = seed >>> 24;
    }
    const json = JSON.stringify({ "entry.tsx": data.toString("base64") });
    await expect(encodePluginFilesJson(json)).rejects.toMatchObject({
      status: 413,
    });
  });

  it("rejects damaged compressed records", async () => {
    await expect(
      decodePluginFilesJson(
        JSON.stringify({
          format: "savia.plugin-files.gzip.v1",
          data: "broken",
        }),
      ),
    ).rejects.toThrow();
  });
  it("bounds expansion of compressed records", async () => {
    const stream = new Blob(["x".repeat(31 * 1024 * 1024)])
      .stream()
      .pipeThrough(new CompressionStream("gzip"));
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 8192)
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    await expect(
      decodePluginFilesJson(
        JSON.stringify({
          format: "savia.plugin-files.gzip.v1",
          data: btoa(binary),
        }),
      ),
    ).rejects.toThrow("Expanded plugin source exceeds");
  });
});
