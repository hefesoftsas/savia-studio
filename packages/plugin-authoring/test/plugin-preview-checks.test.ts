import { beforeAll, describe, expect, it } from "vitest";
import { buildPluginIdeBundles } from "../../../apps/admin/build/plugin-ide-runtime";
import { compileAuthoringProject, createPluginProject } from "../src/project";

let bundles: Awaited<ReturnType<typeof buildPluginIdeBundles>>;
beforeAll(async () => {
  bundles = await buildPluginIdeBundles();
});

describe("plugin preview check compilation", () => {
  it("preserves starter checks through compilation and keeps IDs stable across label changes", async () => {
    const files = createPluginProject();
    const checks = JSON.parse(files["preview.json"]).checks;
    expect(checks).toHaveLength(1);
    const changed = {
      ...files,
      "entry.tsx": files["entry.tsx"]
        .replace("Savia plugin", "My plugin")
        .replace("Add one", "Increment"),
    };
    const compiled = await compileAuthoringProject(changed, bundles);
    expect(compiled.fixtures.checks).toEqual(checks);
    for (const step of checks[0].steps) {
      expect(changed["entry.tsx"]).toContain(`data-testid="${step.testId}"`);
    }
  });

  it("accepts older projects without checks", async () => {
    const files = createPluginProject();
    files["preview.json"] = JSON.stringify({ collections: {}, settings: {} });
    expect((await compileAuthoringProject(files, bundles)).fixtures).toEqual({
      collections: {},
      settings: {},
    });
  });
});
