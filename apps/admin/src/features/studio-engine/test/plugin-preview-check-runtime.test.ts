import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { pluginPreviewCheckRuntime } from "../plugin-preview-check-runtime";
import { createPluginPreviewDocument } from "../plugin-ide-preview";

function harness(html: string) {
  const dom = new JSDOM(`<!doctype html><div id="root">${html}</div>`, {
    runScripts: "outside-only",
  });
  // JSDOM does not perform layout. Supply geometry for the visibility checks.
  dom.window.Element.prototype.getClientRects = function () {
    return [{ width: 20, height: 20 }] as unknown as DOMRectList;
  };
  const api = dom.window.eval(
    `${pluginPreviewCheckRuntime}; previewBindForms(document.getElementById('root')); ({previewRenderSmoke, previewRunChecks})`,
  ) as {
    previewRenderSmoke: (
      root: Element,
      healthy: () => boolean,
    ) => Promise<boolean>;
    previewRunChecks: (
      root: Element,
      checks: unknown[],
      healthy: () => boolean,
      report: (index: number, passed: boolean, step?: number) => void,
    ) => Promise<boolean>;
  };
  return { dom, api, root: dom.window.document.getElementById("root")! };
}

describe("preview check harness", () => {
  it("counts visible direct data rows after filtering, excluding nested tables", async () => {
    const { dom, api, root } = harness(
      '<button data-testid="open">Open</button><table data-testid="tasks"><thead><tr><th>Task</th></tr></thead><tbody><tr><td>One<table><tbody><tr><td>Nested</td></tr></tbody></table></td></tr><tr><td>Two</td></tr><tr hidden><td>Hidden</td></tr></tbody><tfoot><tr><td>Total</td></tr></tfoot></table>',
    );
    root.querySelector("button")!.addEventListener("click", () => {
      root.querySelector("tbody > tr:nth-child(2)")!.setAttribute("hidden", "");
    });
    const report = vi.fn();
    await expect(
      api.previewRunChecks(
        root,
        [
          {
            name: "Open tasks",
            steps: [
              { action: "expectRowCount", testId: "tasks", count: 2 },
              { action: "click", testId: "open" },
              { action: "expectRowCount", testId: "tasks", count: 1 },
            ],
          },
        ],
        () => true,
        report,
      ),
    ).resolves.toBe(true);
    expect(report).toHaveBeenCalledWith(1, true);
    dom.window.close();
  });

  it("runs visible interactions and waits for updated text", async () => {
    const { dom, api, root } = harness(
      '<p data-testid="value">Counter: 0</p><button data-testid="add">Add</button>',
    );
    const button = root.querySelector("button")!;
    button.addEventListener("click", () => {
      dom.window.setTimeout(() => {
        root.querySelector("p")!.textContent = "Counter: 1";
      }, 10);
    });
    const reports: unknown[] = [];
    await expect(api.previewRenderSmoke(root, () => true)).resolves.toBe(true);
    await expect(
      api.previewRunChecks(
        root,
        [
          {
            name: "Increment",
            steps: [
              { action: "expectText", testId: "value", text: "Counter: 0" },
              { action: "click", testId: "add" },
              { action: "expectText", testId: "value", text: "Counter: 1" },
            ],
          },
        ],
        () => true,
        (index, passed) => reports.push({ index, passed }),
      ),
    ).resolves.toBe(true);
    expect(reports).toEqual([{ index: 1, passed: true }]);
    dom.window.close();
  });

  it.each([
    '<button type="submit" data-testid="save">Save</button>',
    '<input type="submit" data-testid="save" value="Save">',
  ])(
    "runs the form handler and cancels only native submission for %s",
    async (button) => {
      const { dom, api, root } = harness(
        '<form><input required data-testid="name">' +
          button +
          '<p data-testid="status">Waiting</p></form>',
      );
      const form = root.querySelector("form")!;
      const submissions: SubmitEvent[] = [];
      form.addEventListener("submit", (event) => {
        submissions.push(event);
        root.querySelector("p")!.textContent = event.defaultPrevented
          ? "Already canceled"
          : root.querySelector("input")!.value;
      });
      await expect(
        api.previewRunChecks(
          root,
          [
            {
              name: "Save",
              steps: [
                { action: "fill", testId: "name", value: "Oak" },
                { action: "click", testId: "save" },
                { action: "expectText", testId: "status", text: "Oak" },
              ],
            },
          ],
          () => true,
          vi.fn(),
        ),
      ).resolves.toBe(true);
      expect(submissions).toHaveLength(1);
      expect(submissions[0].defaultPrevented).toBe(true);
      expect(submissions[0].submitter).toBe(
        root.querySelector('[data-testid="save"]'),
      );
      dom.window.close();
    },
  );

  it("respects required fields and canceled clicks before dispatching submit", () => {
    const { dom, root } = harness(
      '<form><input required><button type="submit"><span>Save</span></button></form>',
    );
    const onSubmit = vi.fn();
    root.addEventListener("submit", onSubmit);
    const click = () => root.querySelector("span")!.click();
    click();
    expect(onSubmit).not.toHaveBeenCalled();
    root.querySelector("input")!.value = "Oak";
    root.addEventListener("click", (event) => event.preventDefault(), {
      once: true,
    });
    click();
    expect(onSubmit).not.toHaveBeenCalled();
    click();
    expect(onSubmit).toHaveBeenCalledOnce();
    dom.window.close();
  });

  it("waits for controls in a disabled fieldset to become usable", async () => {
    const { dom, api, root } = harness(
      '<fieldset disabled><input data-testid="field"><button data-testid="add">Add</button></fieldset>',
    );
    const fieldset = root.querySelector("fieldset")!;
    const changed = vi.fn();
    root
      .querySelector("input")!
      .addEventListener("input", () => changed(fieldset.disabled));
    const clicked = vi.fn();
    root.querySelector("button")!.addEventListener("click", clicked);
    dom.window.setTimeout(() => {
      fieldset.disabled = false;
    }, 15);
    await expect(
      api.previewRunChecks(
        root,
        [
          {
            name: "Ready",
            steps: [
              { action: "fill", testId: "field", value: "Oak" },
              { action: "click", testId: "add" },
            ],
          },
        ],
        () => true,
        vi.fn(),
      ),
    ).resolves.toBe(true);
    expect(changed).toHaveBeenCalledWith(false);
    expect(clicked).toHaveBeenCalledOnce();
    dom.window.close();
  });

  it("fills editable inputs and stops at the first failed check", async () => {
    const { dom, api, root } = harness(
      '<input data-testid="input"><p data-testid="value" hidden>secret</p><button data-testid="next">Next</button>',
    );
    let clicked = false;
    let input = false;
    root.querySelector("input")!.addEventListener("input", () => {
      input = true;
    });
    root.querySelector("button")!.addEventListener("click", () => {
      clicked = true;
    });
    const reports: unknown[] = [];
    await expect(
      api.previewRunChecks(
        root,
        [
          {
            name: "Fill",
            steps: [{ action: "fill", testId: "input", value: "hello" }],
          },
          {
            name: "Hidden",
            steps: [{ action: "expectText", testId: "value", text: "secret" }],
          },
          { name: "Never", steps: [{ action: "click", testId: "next" }] },
        ],
        () => true,
        (index, passed, step) =>
          reports.push({ index, passed, ...(step ? { step } : {}) }),
      ),
    ).resolves.toBe(false);
    expect(root.querySelector("input")!.value).toBe("hello");
    expect(input).toBe(true);
    expect(clicked).toBe(false);
    expect(reports).toEqual([
      { index: 1, passed: true },
      { index: 2, passed: false, step: 1 },
    ]);
    dom.window.close();
  }, 5000);

  it("rejects duplicate visible targets and aborts unhealthy checks", async () => {
    const { dom, api, root } = harness(
      '<button data-testid="add">One</button><button data-testid="add">Two</button>',
    );
    const reports: unknown[] = [];
    const checks = [
      { name: "Click", steps: [{ action: "click", testId: "add" }] },
    ];
    await expect(
      api.previewRunChecks(
        root,
        checks,
        () => true,
        (index, passed) => reports.push({ index, passed }),
      ),
    ).resolves.toBe(false);
    await expect(
      api.previewRunChecks(
        root,
        checks,
        () => false,
        () => {},
      ),
    ).resolves.toBe(false);
    expect(reports).toEqual([{ index: 1, passed: false }]);
    dom.window.close();
  }, 5000);

  it("enables checks only in the verification document", () => {
    const fixtures = { collections: {}, settings: {}, checks: [] };
    const store = { collections: [] } as never;
    function payload(html: string) {
      const dom = new JSDOM(html);
      const value = JSON.parse(
        dom.window.document.getElementById("preview-payload")!.textContent!,
      );
      dom.window.close();
      return value;
    }
    expect(
      payload(createPluginPreviewDocument("", fixtures, store, "s", "en"))
        .runChecks,
    ).toBe(false);
    expect(
      payload(
        createPluginPreviewDocument("", fixtures, store, "s", "en", undefined, {
          runChecks: true,
        }),
      ).runChecks,
    ).toBe(true);
  });

  it("reports the render and interaction checks before ready without exposing fixture data", async () => {
    const fixtures = {
      collections: { records: [{ privateValue: "private-record" }] },
      settings: {},
      checks: [
        {
          name: "private-check-name",
          steps: [
            {
              action: "expectText" as const,
              testId: "value",
              text: "private-record",
            },
          ],
        },
      ],
    };
    const html = createPluginPreviewDocument(
      "",
      fixtures,
      { collections: [] } as never,
      "check-session",
      "es",
      undefined,
      { runChecks: true },
    );
    const dom = new JSDOM(html, { runScripts: "outside-only" });
    dom.window.Element.prototype.getClientRects = function () {
      return [{ width: 20, height: 20 }] as unknown as DOMRectList;
    };
    dom.window.requestAnimationFrame = (callback) => {
      callback(0);
      return 1;
    };
    const messages: Array<{
      kind: string;
      message: string;
      index?: number;
      passed?: boolean;
    }> = [];
    dom.window.addEventListener("message", (event) => {
      if (event.data?.type === "savia-plugin-ide") messages.push(event.data);
    });
    Object.assign(dom.window, {
      __testPlugin: {
        render(root: HTMLElement) {
          const text = dom.window.document.createElement("p");
          text.dataset.testid = "value";
          text.textContent = "private-record";
          root.append(text);
          dom.window.console.log("private-record");
        },
      },
    });
    const source = dom.window.document.querySelector(
      'script[type="module"]',
    )!.textContent!;
    const replaced = source.replace(
      /const sourceUrl = .*?\n\s*const plugin = await import\(sourceUrl\);\n\s*URL\.revokeObjectURL\(sourceUrl\);\n\s*if \(typeof plugin\.render.*?\n\s*const cleanup = await plugin\.render\(.*?\);/s,
      "const plugin = window.__testPlugin; const cleanup = await plugin.render(document.getElementById('root'), savia);",
    );
    expect(replaced).not.toBe(source);
    await dom.window.eval(`(async () => { ${replaced} })()`);
    await vi.waitFor(() =>
      expect(messages.map((message) => message.kind)).toEqual([
        "check",
        "check",
        "ready",
      ]),
    );
    expect(messages[0]).toMatchObject({ index: 0, passed: true });
    expect(messages[1]).toMatchObject({ index: 1, passed: true });
    expect(JSON.stringify(messages)).not.toContain("private-record");
    expect(JSON.stringify(messages)).not.toContain("private-check-name");
    dom.window.close();
  });
});
