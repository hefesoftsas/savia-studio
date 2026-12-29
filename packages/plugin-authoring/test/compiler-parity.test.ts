import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { buildPluginIdeBundles } from "../../../apps/admin/build/plugin-ide-runtime";
import {
  compileAuthoringProject,
  packageAuthoringProject,
} from "../src/compiler";
import { parsePluginProject, serializePluginProject } from "../src/project";
import {
  createPluginProject,
  packagePluginProject,
} from "../../../apps/admin/src/features/studio-engine/plugin-ide-project";
let bundles: Awaited<ReturnType<typeof buildPluginIdeBundles>>;
beforeAll(async () => {
  bundles = await buildPluginIdeBundles();
});
describe("shared browser and native authoring compiler", () => {
  it("preserves optional and localized categories through IDE projects and ZIPs", async () => {
    const files = createPluginProject();
    const manifest = JSON.parse(files["savia-extension.json"]);
    expect(manifest.categories).toEqual(["General"]);
    const categories = [
      "Travel",
      {
        id: "customer-support",
        label: "Support",
        labels: { es: "Soporte", pt: "Suporte" },
      },
    ];
    manifest.categories = categories;
    files["savia-extension.json"] = JSON.stringify(manifest);
    const restored = parsePluginProject(serializePluginProject(files));
    const packaged = await packageAuthoringProject(restored, bundles);
    expect(packaged.manifest.categories).toEqual(categories);
    // The manifest is the first stored ZIP entry.
    const zip = packaged.zipBytes;
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    const start = 30 + view.getUint16(26, true) + view.getUint16(28, true);
    const bytes = zip.subarray(start, start + view.getUint32(18, true));
    expect(JSON.parse(new TextDecoder().decode(bytes)).categories).toEqual(
      categories,
    );
    expect((await packagePluginProject(restored)).entryJs).toBe(
      packaged.entryJs,
    );

    delete manifest.categories;
    files["savia-extension.json"] = JSON.stringify(manifest);
    expect(
      (await compileAuthoringProject(files, bundles)).manifest,
    ).not.toHaveProperty("categories");
  });

  it("loads only the compiler bundles referenced by the retained project", async () => {
    const lazyBundles = {
      runtimeBundle: vi.fn(async () => bundles.runtimeBundle),
      vendorBundles: {
        zod: vi.fn(async () => bundles.vendorBundles.zod),
        "pdf-lib": vi.fn(async () => bundles.vendorBundles["pdf-lib"]),
      },
    };
    const files = createPluginProject();
    const starter = await compileAuthoringProject(files, lazyBundles);
    expect(lazyBundles.runtimeBundle).toHaveBeenCalledOnce();
    expect(starter.entryJs).toBe(
      (await compileAuthoringProject(files, bundles)).entryJs,
    );
    expect(lazyBundles.vendorBundles.zod).not.toHaveBeenCalled();
    expect(lazyBundles.vendorBundles["pdf-lib"]).not.toHaveBeenCalled();

    const archive = {
      ...files,
      "original-source.json": JSON.stringify({
        "entry.tsx":
          'import { z } from "zod"; export function render(el) { el.textContent = z.string().parse("Hello"); }',
        "unused.ts":
          'import { PDFDocument } from "pdf-lib"; export { PDFDocument };',
      }),
    };
    const compiled = await compileAuthoringProject(archive, lazyBundles);
    expect(compiled.entryJs).toBe(
      (await compileAuthoringProject(archive, bundles)).entryJs,
    );
    expect(lazyBundles.vendorBundles.zod).toHaveBeenCalledOnce();
    expect(lazyBundles.vendorBundles["pdf-lib"]).not.toHaveBeenCalled();
    const browser = await packagePluginProject(archive);
    expect(browser.entryJs).toBe(compiled.entryJs);
  });

  it("produces identical deterministic ZIP bytes and fixtures without running source", async () => {
    const files = createPluginProject();
    files["entry.tsx"] =
      'globalThis.__saviaSourceExecuted = true; export function render(el: HTMLElement) { el.textContent="Hello"; }';
    const native = await packageAuthoringProject(files, bundles);
    const browser = await packagePluginProject(files);
    expect(native.zipBytes).toEqual(
      new Uint8Array(await browser.blob.arrayBuffer()),
    );
    expect(native.entryJs).toContain('el.textContent="Hello"');
    expect((globalThis as any).__saviaSourceExecuted).toBeUndefined();
    expect((await compileAuthoringProject(files, bundles)).fixtures).toEqual({
      collections: {},
      settings: {},
      checks: JSON.parse(files["preview.json"]).checks,
    });
    expect((await packageAuthoringProject(files, bundles)).zipBytes).toEqual(
      native.zipBytes,
    );
  });
  it("retains nested SDK sources, assets and CommonJS cycles in both adapters", async () => {
    const files = createPluginProject();
    files["original-source.json"] = JSON.stringify({
      "packages/example/src/entry.tsx":
        'import { greeting } from "@savia/test"; import image from "./image.png"; import "./style.css"; export function render(el) { el.textContent=greeting+image; }',
      "packages/test/src/index.ts":
        'import { name } from "./name"; export const greeting=name;',
      "packages/test/src/name.ts":
        'import { greeting } from "./index"; export const name="Hi";',
      "packages/example/src/image.png": "data:image/png;base64,aGVsbG8=",
      "packages/example/src/style.css": ".example {color:red}",
    });
    const native = await packageAuthoringProject(files, bundles);
    expect(native.zipBytes).toEqual(
      new Uint8Array(
        await (await packagePluginProject(files)).blob.arrayBuffer(),
      ),
    );
    expect(native.entryJs).toContain("data:image/png;base64,aGVsbG8=");
    expect(native.entryJs).toContain("packages/test/src/name.ts");
  });
  it("rebuilds a plugin using the shared step wizard and its styles in both editors", async () => {
    const files = createPluginProject();
    const shared = [
      "plugin-ui/src/wizard.tsx",
      "plugin-ui/src/wizard.css",
      "studio-shared/src/plugin-locale-react.ts",
      "studio-shared/src/plugin-localization.ts",
    ];
    files["original-source.json"] = JSON.stringify({
      "packages/example/entry.tsx": `
        import { Wizard } from "@savia/plugin-ui/wizard";
        import { createRoot } from "react-dom/client";
        export function render(element) {
          const root = createRoot(element);
          root.render(
            <Wizard steps={[{ id: "review", title: "Review" }]} activeIndex={0}
              onStepChange={() => {}} finish={<button>Confirm</button>}>
              Project details
            </Wizard>
          );
          return () => root.unmount();
        }`,
      ...Object.fromEntries(
        shared.map((path) => [
          `packages/${path}`,
          readFileSync(new URL(`../../${path}`, import.meta.url), "utf8"),
        ]),
      ),
    });
    const fallback = vi.fn(
      async () => bundles.vendorBundles["@savia/plugin-ui/wizard"],
    );
    const native = await packageAuthoringProject(files, {
      ...bundles,
      vendorBundles: {
        ...bundles.vendorBundles,
        "@savia/plugin-ui/wizard": fallback,
      },
    });
    expect(fallback).not.toHaveBeenCalled();
    expect((await packagePluginProject(files)).entryJs).toBe(native.entryJs);
    expect(native.entryJs).toContain("packages/plugin-ui/src/wizard.tsx");
    expect(native.entryJs).toContain(".savia-wizard-nav");
  });
  it("loads the built-in wizard only for new and archived projects that need it", async () => {
    const wizard = vi.fn(
      async () => bundles.vendorBundles["@savia/plugin-ui/wizard"],
    );
    const lazyBundles = {
      ...bundles,
      vendorBundles: {
        ...bundles.vendorBundles,
        "@savia/plugin-ui/wizard": wizard,
      },
    };
    const files = createPluginProject();
    await compileAuthoringProject(files, lazyBundles);
    files["entry.tsx"] = `// SaviaPluginUI.Wizard
      export function render(el) { el.textContent = "SaviaPluginUI"; }`;
    await compileAuthoringProject(files, lazyBundles);
    expect(wizard).not.toHaveBeenCalled();
    const entry = `export function render(element) {
      const root = createRoot(element);
      root.render(<SaviaPluginUI.WizardSteps label="Setup" steps={[{id:"name", title:"Name"}]}
        activeIndex={0} onStepChange={() => {}} />);
      return () => root.unmount();
    }`;
    files["entry.tsx"] = entry;
    const single = await compileAuthoringProject(files, lazyBundles);
    expect(wizard).toHaveBeenCalledOnce();
    expect(single.entryJs).toContain(".savia-wizard-nav");
    expect((await packagePluginProject(files)).entryJs).toBe(single.entryJs);
    files["original-source.json"] = JSON.stringify({
      "entry.tsx": `import * as SaviaPluginUI from "@savia/plugin-ui/wizard";
        import { createRoot } from "react-dom/client";
        ${entry}`,
    });
    const archive = await compileAuthoringProject(files, lazyBundles);
    expect(wizard).toHaveBeenCalledTimes(2);
    expect(archive.entryJs).toContain(".savia-wizard-nav");
    expect((await packagePluginProject(files)).entryJs).toBe(archive.entryJs);
  });
  it("rejects arbitrary npm resolution, missing assets and unsafe fixtures", async () => {
    const files = createPluginProject();
    for (const source of [
      'import x from "unsupported-package"; export function render(el) { el.textContent=x; }',
      'import x from "./missing.png"; export function render(el) { el.textContent=x; }',
    ])
      await expect(
        compileAuthoringProject(
          {
            ...files,
            "original-source.json": JSON.stringify({ "entry.tsx": source }),
          },
          bundles,
        ),
      ).rejects.toThrow();
    await expect(
      compileAuthoringProject(
        {
          ...files,
          "preview.json": '{"collections":{},"settings":{"__proto__":{}}}',
        },
        bundles,
      ),
    ).rejects.toThrow("Unsafe");
  });
  it("enforces the authored entry and original archive byte limits", async () => {
    const files = createPluginProject();
    await expect(
      compileAuthoringProject(
        { ...files, "entry.tsx": "x".repeat(2 * 1024 * 1024 + 1) },
        bundles,
      ),
    ).rejects.toThrow();
    await expect(
      compileAuthoringProject(
        {
          ...files,
          "original-source.json": JSON.stringify({
            "entry.tsx": "x".repeat(2 * 1024 * 1024),
          }),
        },
        bundles,
      ),
    ).rejects.toThrow();
  });
});
