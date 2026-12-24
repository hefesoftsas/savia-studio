import { describe, expect, it } from "vitest";
import {
  applyDraftPatch,
  applyDraftPatches,
  createDraftPatch,
  fingerprint,
} from "../src/plugin-draft-diff";
import {
  type PluginProjectFiles,
  pluginProjectRestoreSchema,
} from "../src/plugin-projects";

const base: PluginProjectFiles = {
  "entry.tsx": "// Compiled fallback\r\n",
  "savia-extension.json": "{\n",
  "store.json": "{}",
  "preview.json": "{}",
  "original-source.json": JSON.stringify({
    "app/entry.tsx": "export function render() {}\r\n",
    "app/card.css": "h1 { color: navy; }",
    "app/icon.png": "data:image/png;base64," + "YWJj".repeat(2500),
  }),
};

describe("Studio source patches", () => {
  it("verifies a streamed chain and stops decoding after the first damaged link", async () => {
    const middle = { ...base, "preview.json": "{ incomplete" };
    const end = {
      ...middle,
      "original-source.json": middle["original-source.json"]!.replace(
        "navy",
        "blue",
      ),
    };
    const a = await createDraftPatch(base, middle);
    const b = await createDraftPatch(middle, end);
    expect(b.edits.map((edit) => edit.file)).toEqual(["src/app/card.css"]);
    expect(JSON.stringify(b)).not.toContain("base64");
    const start = await fingerprint(base);
    const reversedKeys = Object.fromEntries(
      Object.entries(base).reverse(),
    ) as PluginProjectFiles;
    expect(await applyDraftPatches(reversedKeys, [a, b], start)).toEqual(end);
    await expect(applyDraftPatches(base, [a, b], b.target)).rejects.toThrow(
      "base digest",
    );
    let reachedSecond = false;
    async function* damaged() {
      yield { ...a, target: b.target };
      reachedSecond = true;
      yield b;
    }
    await expect(applyDraftPatches(base, damaged(), start)).rejects.toThrow(
      "expected content",
    );
    expect(reachedSecond).toBe(false);
    expect(await fingerprint(base)).toBe(start);
  });

  it("restores arbitrary retained file additions, removals and exact serialization", async () => {
    const map = (prefix: string) =>
      Object.fromEntries(
        Array.from({ length: 256 }, (_, index) => [
          prefix + "/" + index + ".ts",
          "//" + index + " 🪴\n",
        ]),
      );
    const before = {
      ...base,
      "original-source.json": JSON.stringify(map("old")),
    };
    const after = {
      ...base,
      "original-source.json": JSON.stringify(map("new")),
    };
    const rename = await createDraftPatch(before, after);
    expect(rename.edits).toHaveLength(512);
    expect(await applyDraftPatch(before, rename)).toStrictEqual(after);
    const pretty = {
      ...after,
      "original-source.json": JSON.stringify(map("new"), null, 2),
    };
    const format = await createDraftPatch(after, pretty);
    expect(format.modules).toBe(false);
    expect(await applyDraftPatches(before, [rename, format])).toStrictEqual(
      pretty,
    );
  });

  it("binds a compact restore to positive versions and only the reviewed digest", async () => {
    const restore = {
      version: 30,
      restoreVersion: 2,
      restoreHash: await fingerprint(base),
    };
    expect(pluginProjectRestoreSchema.parse(restore)).toEqual(restore);
    for (const change of [
      { version: 0 },
      { restoreVersion: 0 },
      { restoreHash: "invalid" },
      { files: base },
      { history: [] },
    ])
      expect(
        pluginProjectRestoreSchema.safeParse({ ...restore, ...change }).success,
      ).toBe(false);
  });
});
