import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  compileAuthoringProject,
  createPluginProject,
  type IdeFiles,
} from "@savia/plugin-authoring/project";
import { pluginCheckBrowser } from "./plugin-check-browser.mts";
import { buildPluginIdeBundles } from "../build/plugin-ide-runtime.ts";
import { createPluginPreviewDocument } from "../src/features/studio-engine/plugin-ide-preview.ts";
import { withVisualInspector } from "../src/features/studio-engine/plugin-visual-preview.ts";
import { analyzeVisualSource } from "../src/features/studio-engine/plugin-visual-source-analysis.ts";
import {
  applyVisualEdits,
  bindVisualAnalysis,
} from "../src/features/studio-engine/plugin-visual-source-edits.ts";

type PreviewEvent = {
  frame: string;
  origin: string;
  data: {
    type: string;
    session: string;
    kind?: string;
    index?: number;
    step?: number;
    passed?: boolean;
    message?: string;
    id?: string | null;
    ids?: string[];
  };
};
type TestWindow = typeof window & { previewEvents: PreviewEvent[] };

const bundles = await buildPluginIdeBundles();
const base = createPluginProject();
async function documentFor(
  files: IdeFiles,
  runChecks = false,
  visual?: ReturnType<typeof analyzeVisualSource>["targets"],
) {
  const { entryJs, fixtures, store } = await compileAuthoringProject(
    files,
    bundles,
  );
  const session = randomUUID();
  const html = createPluginPreviewDocument(
    entryJs,
    fixtures,
    store,
    session,
    "en",
    undefined,
    runChecks ? { runChecks: true } : undefined,
  );
  return { session, html: visual ? withVisualInspector(html, visual) : html };
}

const browser = await pluginCheckBrowser.launch();
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  const requests: string[] = [];
  await context.route(/^https?:\/\//, async (route) => {
    requests.push(route.request().url());
    await route.abort();
  });
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.setContent("<!doctype html><html><body></body></html>");
  await page.evaluate(() => {
    const target = window as TestWindow;
    target.previewEvents = [];
    window.addEventListener("message", (event) => {
      const frame = Array.from(document.querySelectorAll("iframe")).find(
        (item) => item.contentWindow === event.source,
      );
      if (frame)
        target.previewEvents.push({
          frame: frame.id,
          origin: event.origin,
          data: event.data,
        });
    });
  });

  async function mount(
    id: string,
    document: { session: string; html: string },
    mode: "visible" | "inert" | "offscreen" = "visible",
  ) {
    await page.evaluate(
      ({ id, html, mode }) => {
        const frame = window.document.createElement("iframe");
        frame.id = id;
        frame.setAttribute("sandbox", "allow-scripts");
        frame.style.cssText =
          mode === "visible"
            ? "width:800px;height:600px"
            : "position:absolute;top:0;width:800px;height:600px;opacity:0;pointer-events:none;z-index:-1;left:" +
              (mode === "offscreen" ? "-10000px" : "0");
        if (mode !== "visible") frame.inert = true;
        frame.srcdoc = html;
        window.document.body.append(frame);
      },
      { id, html: document.html, mode },
    );
  }
  async function events(id: string) {
    return page.evaluate(
      (id) =>
        (window as TestWindow).previewEvents.filter(
          (event) => event.frame === id,
        ),
      id,
    );
  }
  async function waitForKind(id: string, kind: string) {
    await page.waitForFunction(
      ({ id, kind }) =>
        (window as TestWindow).previewEvents.some(
          (event) =>
            event.frame === id &&
            (event.data.kind === kind ||
              (kind === "ready" && event.data.kind === "error")),
        ),
      { id, kind },
      { timeout: 20_000 },
    );
    const received = (await events(id)).map((event) => event.data);
    assert(
      received.some((event) => event.kind === kind),
      id + " did not reach " + kind + ": " + JSON.stringify(received),
    );
  }

  // The visible instance retains its own state while a separate opaque,
  // inert, offscreen frame runs the actual compiled starter's checks.
  await mount("foreground", await documentFor(base));
  await waitForKind("foreground", "ready");
  const foreground = page.frameLocator("#foreground");
  await foreground.getByTestId("counter-add").click();
  assert.equal(
    await foreground.getByTestId("counter-value").textContent(),
    "Counter: 1",
  );
  await mount("verification", await documentFor(base, true), "inert");
  await waitForKind("verification", "ready");
  const success = await events("verification");
  assert.deepEqual(
    success
      .filter((event) => event.data.kind === "check")
      .map(({ data }) => [data.index, data.passed, data.step]),
    [
      [0, true, undefined],
      [1, true, undefined],
    ],
  );
  assert.ok(success.every((event) => event.origin === "null"));
  assert.equal(
    await foreground.getByTestId("counter-value").textContent(),
    "Counter: 1",
  );
  await mount("offscreen", await documentFor(base, true), "offscreen");
  await waitForKind("offscreen", "ready");
  assert.deepEqual(
    (await events("offscreen"))
      .filter((event) => event.data.kind === "check")
      .map(({ data }) => [data.index, data.passed]),
    [
      [0, true],
      [1, true],
    ],
  );

  // Use a controlled React field and a real submit button. The check must
  // trigger the handler once per click without navigating or making a request.
  const form: IdeFiles = {
    ...base,
    "entry.tsx": `export function render(element: HTMLElement) {
      const root = createRoot(element);
      function Editor() {
        const [name, setName] = React.useState("");
        const [saved, setSaved] = React.useState("");
        return <form onSubmit={(event) => {
          event.preventDefault();
          setSaved((previous) => previous + name);
        }}>
          <input required data-testid="name" value={name} onChange={(event) => setName(event.target.value)} />
          <button type="submit" data-testid="save">Save</button>
          <input type="submit" data-testid="save-again" value="Save again" />
          <p data-testid="status">{saved || "Waiting"}</p>
        </form>;
      }
      root.render(<Editor />);
      return () => root.unmount();
    }`,
    "preview.json": JSON.stringify({
      collections: {},
      settings: {},
      checks: [
        {
          name: "Save a name",
          steps: [
            { action: "fill", testId: "name", value: "Oak" },
            { action: "click", testId: "save" },
            { action: "expectText", testId: "status", text: "Oak" },
            { action: "click", testId: "save-again" },
            { action: "expectText", testId: "status", text: "OakOak" },
          ],
        },
      ],
    }),
  };
  await mount("form-preview", await documentFor(form));
  await waitForKind("form-preview", "ready");
  const editor = page.frameLocator("#form-preview");
  await editor.getByTestId("save").click();
  assert.equal(await editor.getByTestId("status").textContent(), "Waiting");
  await editor.getByTestId("name").fill("Pine");
  await editor.getByTestId("save").click();
  await editor.getByText("Pine", { exact: true }).waitFor();
  await mount("form", await documentFor(form, true), "inert");
  await waitForKind("form", "ready");
  assert.deepEqual(
    (await events("form"))
      .filter((event) => event.data.kind === "check")
      .map(({ data }) => [data.index, data.passed]),
    [
      [0, true],
      [1, true],
    ],
  );

  assert.equal(await editor.getByTestId("status").textContent(), "Pine");

  // Real layout distinguishes hidden targets and duplicate visible IDs.
  const altered: IdeFiles = {
    ...base,
    "entry.tsx": base["entry.tsx"].replace(
      "</section>",
      '<button data-testid="duplicate">First</button><button data-testid="duplicate">Second</button><span hidden data-testid="hidden-value">Hidden</span></section>',
    ),
  };
  const cases = [
    {
      id: "wrong-text",
      step: { action: "expectText", testId: "counter-value", text: "Wrong" },
    },
    { id: "duplicate", step: { action: "click", testId: "duplicate" } },
    {
      id: "hidden",
      step: { action: "expectText", testId: "hidden-value", text: "Hidden" },
    },
  ];
  for (const { id, step } of cases) {
    const files: IdeFiles = {
      ...altered,
      "preview.json": JSON.stringify({
        collections: {},
        settings: {},
        checks: [
          {
            name: "Initial",
            steps: [
              {
                action: "expectText",
                testId: "counter-value",
                text: "Counter: 0",
              },
            ],
          },
          {
            name: "Failure",
            steps: [
              {
                action: "expectText",
                testId: "counter-value",
                text: "Counter: 0",
              },
              step,
            ],
          },
        ],
      }),
    };
    await mount(id, await documentFor(files, true), "inert");
    await waitForKind(id, "error");
    const messages = await events(id);
    const checks = messages
      .filter((event) => event.data.kind === "check")
      .map(({ data }) => data);
    assert.deepEqual(
      checks.map(({ index, passed, step }) => [index, passed, step]),
      [
        [0, true, undefined],
        [1, true, undefined],
        [2, false, 2],
      ],
      id,
    );
    assert.ok(!messages.some((event) => event.data.kind === "ready"), id);
    assert.ok(
      checks.every(
        (check) =>
          !JSON.stringify(check).includes("Wrong") &&
          !JSON.stringify(check).includes("Hidden"),
      ),
      id,
    );
  }

  // A failed check must leave React's root intact for pagehide cleanup.
  const failed: IdeFiles = {
    ...base,
    "preview.json": JSON.stringify({
      collections: {},
      settings: {},
      checks: [
        {
          name: "Failure after click",
          steps: [
            { action: "click", testId: "counter-add" },
            { action: "expectText", testId: "counter-value", text: "Wrong" },
          ],
        },
      ],
    }),
  };
  await mount("cleanup", await documentFor(failed, true), "inert");
  await waitForKind("cleanup", "error");
  const cleanupView = page.frameLocator("#cleanup");
  assert.equal(
    await cleanupView.getByTestId("counter-value").textContent(),
    "Counter: 1",
  );
  assert.equal(await cleanupView.locator("#preview-error").isVisible(), true);
  const cleanupFrame = await (
    await page.locator("#cleanup").elementHandle()
  )?.contentFrame();
  assert.ok(cleanupFrame);
  const unmounted = await cleanupFrame.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pagehide"));
    return document.getElementById("root")?.childNodes.length === 0;
  });
  assert.equal(unmounted, true);
  await cleanupFrame.goto("about:blank");
  assert.deepEqual(pageErrors, []);

  // Foreground render failures also retain the React-owned nodes until cleanup.
  const hidden: IdeFiles = {
    ...base,
    "entry.tsx": base["entry.tsx"].replace(
      "<section style=",
      "<section hidden style=",
    ),
  };
  await mount("foreground-error", await documentFor(hidden));
  await waitForKind("foreground-error", "error");
  const foregroundError = page.frameLocator("#foreground-error");
  assert.equal(
    await foregroundError.locator("#preview-error").isVisible(),
    true,
  );
  const errorFrame = await (
    await page.locator("#foreground-error").elementHandle()
  )?.contentFrame();
  assert.ok(errorFrame);
  assert.equal(
    await errorFrame.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent("pagehide"));
      return document.getElementById("root")?.childNodes.length === 0;
    }),
    true,
  );
  assert.deepEqual(pageErrors, []);

  // A final click can schedule a React render that fails after the click
  // returns. Verification must report the failing step before any ready event.
  const crash: IdeFiles = {
    ...base,
    "entry.tsx": base["entry.tsx"].replace(
      "const [value, setValue] = React.useState(count);",
      'const [value, setValue] = React.useState(count); if (value === 1) throw new Error("Expected test render failure");',
    ),
    "preview.json": JSON.stringify({
      collections: {},
      settings: {},
      checks: [
        {
          name: "Final click",
          steps: [{ action: "click", testId: "counter-add" }],
        },
      ],
    }),
  };
  await mount("crash", await documentFor(crash, true), "inert");
  await waitForKind("crash", "error");
  const crashEvents = await events("crash");
  assert.deepEqual(
    crashEvents
      .filter((event) => event.data.kind === "check")
      .map(({ data }) => [data.index, data.passed, data.step]),
    [
      [0, true, undefined],
      [1, false, 1],
    ],
  );
  assert.ok(!crashEvents.some((event) => event.data.kind === "ready"));

  // Direct repeated components are excluded statically. A second reference
  // through an alias also exercises the runtime duplicate-marker defense.
  const repeated: IdeFiles = {
    ...base,
    "entry.tsx":
      "function Repeated() { return <button>Repeated</button>; }\nconst Alias = Repeated;\n" +
      base["entry.tsx"].replace(
        "</section>",
        "<Repeated /><Alias /></section>",
      ),
  };
  const analysis = bindVisualAnalysis(repeated, analyzeVisualSource(repeated));
  const add = analysis.targets.find((target) => target.text === "Add one");
  const duplicate = analysis.targets.find(
    (target) => target.text === "Repeated",
  );
  assert.ok(add && duplicate);
  const changed = applyVisualEdits(repeated, analysis.targets, {
    [add.id]: "Increment",
  });
  assert.ok(changed["entry.tsx"].includes('{"Increment"}'));
  await mount(
    "visual",
    await documentFor(analysis.files, false, analysis.targets),
  );
  await waitForKind("visual", "ready");
  const visual = page.frameLocator("#visual");
  const duplicateButtons = visual.getByRole("button", { name: "Repeated" });
  assert.equal(await duplicateButtons.count(), 2);
  const marker = await duplicateButtons
    .first()
    .getAttribute("data-savia-visual");
  assert.equal(marker, duplicate.id);
  assert.equal(
    await duplicateButtons.nth(1).getAttribute("data-savia-visual"),
    marker,
  );
  await visual.getByRole("button", { name: "Add one" }).click();
  assert.equal(
    await visual.getByTestId("counter-value").textContent(),
    "Counter: 0",
  );
  await page.waitForFunction(
    (id) =>
      (window as TestWindow).previewEvents.some(
        (event) =>
          event.frame === "visual" &&
          event.data.type === "savia-visual-pick" &&
          event.data.id === id,
      ),
    add.id,
  );
  await duplicateButtons.first().click();
  await page.waitForFunction(() =>
    (window as TestWindow).previewEvents.some(
      (event) =>
        event.frame === "visual" &&
        event.data.type === "savia-visual-pick" &&
        event.data.id === null,
    ),
  );
  const visualEvents = await events("visual");
  assert.ok(
    visualEvents
      .filter((event) => event.data.type === "savia-visual-targets")
      .every((event) => !event.data.ids?.includes(duplicate.id)),
  );
  assert.ok(visualEvents.every((event) => event.origin === "null"));
  assert.deepEqual(requests, []);
  await context.close();
  console.log(
    pluginCheckBrowser.name(),
    "preview checks and visual inspection passed.",
  );
} finally {
  await browser.close();
}
