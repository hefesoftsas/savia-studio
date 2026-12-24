// @vitest-environment node
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  createPluginProject,
  parsePluginProject,
  serializePluginProject,
  type IdeFiles,
} from "@savia/plugin-authoring/project";
import {
  applyDraftPatch,
  createDraftPatch,
  type DraftPatch,
} from "@savia/studio-shared/plugin-draft-diff";
import {
  buildComparison,
  exampleDrafts,
  loadDrafts,
} from "./preview-plugin-diff.mts";

const first = createPluginProject();
const archive = "original-source.json";
async function roundTrip(before: IdeFiles, after: IdeFiles) {
  const original = structuredClone(before);
  const patch = await createDraftPatch(before, after);
  const result = await applyDraftPatch(
    before,
    JSON.parse(JSON.stringify(patch)),
  );
  expect(result).toStrictEqual(after);
  expect(before).toStrictEqual(original);
  return patch;
}

describe("local plugin draft comparisons", async () => {
  it("loads exported drafts or a verified chain and refuses skipped or out-of-order revisions", async ({
    onTestFinished,
  }) => {
    const dir = await mkdtemp(join(tmpdir(), "savia-patch-test-"));
    onTestFinished(() => rm(dir, { recursive: true, force: true }));
    const a = join(dir, "base.json"),
      b = join(dir, "second.json");
    const ab = join(dir, "one.json"),
      bc = join(dir, "two.json");
    const second = {
      ...first,
      "entry.tsx": first["entry.tsx"].replace("Savia plugin", "Plan"),
    };
    const third = {
      ...second,
      "entry.tsx": second["entry.tsx"].replace("Add one", "Add a task"),
    };
    await writeFile(a, serializePluginProject(first));
    await writeFile(b, serializePluginProject(second));
    await writeFile(ab, JSON.stringify(await createDraftPatch(first, second)));
    await writeFile(bc, JSON.stringify(await createDraftPatch(second, third)));
    expect(await loadDrafts([a, b])).toEqual(await loadDrafts([a, ab]));
    expect(await loadDrafts([a, ab, bc])).toEqual({ base: first, next: third });
    await expect(loadDrafts([a, bc])).rejects.toThrow("Wrong base");
    await expect(loadDrafts([a, ab, ab])).rejects.toThrow("Wrong base");
    await expect(loadDrafts([a, b, bc])).rejects.toThrow("ordered patches");
  });

  it("preserves incomplete edits, Unicode, line breaks and separate hunks across a restore", async () => {
    const middle = "  // 📝 unchanged\r\n".repeat(100);
    const a = { ...first, "entry.tsx": "😀\r\n" + middle + "A" };
    const b = {
      ...a,
      "entry.tsx": "😁\n" + middle + "B\n",
      "store.json": '{"unfinished":',
    };
    const c = { ...b, "preview.json": "{}" };
    expect((await roundTrip(a, a)).edits).toEqual([]);
    const ab = await roundTrip(a, b);
    expect(ab.edits[0].changes).toHaveLength(2);
    expect(JSON.stringify(ab)).not.toContain("unchanged");
    const bc = await roundTrip(b, c);
    const cb = await roundTrip(c, b);
    expect(cb.target).toBe(ab.target);
    expect(
      await applyDraftPatch(
        await applyDraftPatch(await applyDraftPatch(a, ab), bc),
        cb,
      ),
    ).toStrictEqual(b);
  });

  it("edits retained modules individually and skips unchanged assets and compiled fallbacks", async () => {
    const image = "data:image/png;base64," + "ABCD".repeat(25000);
    const a = {
      ...first,
      [archive]: JSON.stringify({
        "entry.tsx": "A",
        "old.ts": "old",
        "icon.png": image,
      }),
    };
    const b = {
      ...a,
      [archive]: JSON.stringify({
        "entry.tsx": "B",
        "icon.png": image,
        "new.ts": "new",
        "empty.css": "",
      }),
    };
    const patch = await roundTrip(a, b);
    expect(patch.modules).toBe(true);
    expect(patch.edits.map((e) => e.file)).toEqual([
      "src/entry.tsx",
      "src/old.ts",
      "src/new.ts",
      "src/empty.css",
    ]);
    expect(JSON.stringify(patch).length).toBeLessThan(600);
    await roundTrip(b, first);
    await roundTrip(first, b);
  });

  it("reproduces the exact serialized text when archive order or whitespace changes", async () => {
    const a = { ...first, [archive]: '{"a.js":"one","b.js":"two"}' };
    for (const text of [
      '{"b.js":"two","a.js":"one"}',
      '{\n  "a.js": "one", "b.js": "two"\n}',
    ]) {
      expect((await roundTrip(a, { ...a, [archive]: text })).modules).toBe(
        false,
      );
    }
  });

  it("bounds the number of changes for large rewrites", async () => {
    const a = { ...first, "entry.tsx": "a\n".repeat(1500) };
    const b = { ...first, "entry.tsx": "b\n".repeat(1500) };
    expect((await roundTrip(a, b)).edits[0].changes).toHaveLength(1);
    await roundTrip(b, { ...a, "entry.tsx": "" });
  });

  it("rejects wrong, damaged, ambiguous, unsupported and oversized changes", async () => {
    const next = { ...first, "entry.tsx": "edited" };
    const patch = await createDraftPatch(first, next);
    await expect(applyDraftPatch(next, patch)).rejects.toThrow("Wrong base");
    await expect(
      applyDraftPatch(first, { ...patch, edits: [] }),
    ).rejects.toThrow("expected content");
    const edit = (
      file: string,
      changes: DraftPatch["edits"][number]["changes"],
    ) => ({ file, changes });
    for (const edits of [
      [...patch.edits, ...patch.edits],
      [
        edit("entry.tsx", [
          [1, 4, ""],
          [2, 0, "overlap"],
        ]),
      ],
      [edit("entry.tsx", [[9999, 1, ""]])],
      [edit("entry.tsx", [[-1, 0, ""]])],
      [edit("unknown.ts", [[0, 0, ""]])],
      [edit(archive, null)],
      [edit("preview.json", [[0, 0, "x".repeat(102401)]])],
    ])
      await expect(
        applyDraftPatch(first, { ...patch, edits }),
      ).rejects.toThrow();
    const archived = { ...first, [archive]: "{}" };
    const empty = await createDraftPatch(archived, archived);
    for (const file of [
      "src/../a.js",
      "src/unsupported.exe",
      "src/__proto__.js",
      archive,
    ]) {
      await expect(
        applyDraftPatch(archived, {
          ...empty,
          edits: [edit(file, [[0, 0, ""]])],
        }),
      ).rejects.toThrow();
    }
  });

  it("keeps the valid preview and diagnostics when the other side fails", async () => {
    const broken = {
      ...first,
      "store.json": "</script><p>untrusted markup</p>",
    };
    for (const [a, b] of [
      [first, broken],
      [broken, first],
    ]) {
      const { html, compiled } = await buildComparison(
        a,
        await createDraftPatch(a, b),
      );
      expect(compiled).toEqual([a === first, b === first]);
      expect(html).not.toContain("untrusted markup");
      const encoded = html.match(/atob\(\s*"([A-Za-z0-9+/=]+)"/)?.[1];
      const data = JSON.parse(
        gunzipSync(Buffer.from(encoded!, "base64")).toString(),
      );
      expect(data.frames[compiled.indexOf(false)].error).toContain(
        "store.json",
      );
      expect(data.frames[compiled.indexOf(true)].html).toContain(
        "savia-plugin-ide",
      );
    }
  });

  it("compiles the Tasks demo from a saved base and a compact one-file patch", async () => {
    const { base, next } = await exampleDrafts();
    const patch = await roundTrip(base, next);
    const copy = parsePluginProject(serializePluginProject(base));
    const { html, compiled, sizes, project } = await buildComparison(
      copy,
      patch,
    );
    expect(parsePluginProject(project)).toStrictEqual(next);
    expect(patch.edits.map((e) => e.file)).toEqual([
      "src/packages/plugin-example-tasks/entry.tsx",
    ]);
    expect(sizes.patch).toBeLessThan(1024);
    expect(sizes.patch).toBeLessThan(sizes.project / 100);
    expect(compiled).toEqual([true, true]);
    expect(html).not.toContain("__SAVIA_DATA__");
    expect(html).toContain('frame.setAttribute("sandbox", "allow-scripts")');
  });
});
