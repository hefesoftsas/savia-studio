// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { SWRConfig } from "swr";
import { expect, it, vi } from "vitest";
import { CreateWorkflowDialog } from "./create-workflow-dialog";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const request = vi.hoisted(() => vi.fn());
const build = vi.hoisted(() => vi.fn(() => [{ id: "trigger" }]));
vi.mock("@/services/utils", () => ({ makeRequest: request }));
vi.mock("./trigger-node-mapping", () => ({ buildInitialTriggerNodes: build }));

it("waits for intent and preserves the draft across a node catalog retry", async () => {
  const root = createRoot(document.createElement("div"));
  const config = { provider: () => new Map(), shouldRetryOnError: false };
  const create = vi.fn().mockResolvedValue(undefined);
  const close = vi.fn();
  let reject!: (reason: Error) => void;
  const types = [{ type: "manual" }];
  request
    .mockImplementationOnce(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    )
    .mockResolvedValueOnce({ nodeTypes: types });
  const render = async (open: boolean) =>
    act(async () => {
      root.render(
        <SWRConfig value={config}>
          <CreateWorkflowDialog
            open={open}
            onOpenChange={close}
            onCreateWorkflow={create}
          />
        </SWRConfig>,
      );
    });
  try {
    await render(false);
    expect(request).not.toHaveBeenCalled();
    await render(true);
    expect(request).toHaveBeenCalledExactlyOnceWith("/types");
    const input = document.querySelector<HTMLInputElement>("#name")!;
    const submit = document.querySelector<HTMLButtonElement>(
      'button[type="submit"]',
    )!;
    const attempt = () =>
      act(async () => {
        submit.form!.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
      });
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, "Local flow");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(submit.disabled).toBe(true);
    await attempt();
    expect(create).not.toHaveBeenCalled();
    await act(async () => reject(new Error("Offline")));
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    await attempt();
    expect(create).not.toHaveBeenCalled();
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('[role="alert"] button')!
        .click(),
    );
    expect(request).toHaveBeenCalledTimes(2);
    expect(submit.disabled).toBe(false);
    expect(input.value).toBe("Local flow");
    create.mockRejectedValueOnce(new Error("Disconnected"));
    await attempt();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "confirm creation",
    );
    expect(close).not.toHaveBeenCalled();
    expect(input.value).toBe("Local flow");
    expect(submit.disabled).toBe(false);
    expect(build).toHaveBeenCalledExactlyOnceWith("manual", types);
    expect(create).toHaveBeenCalledExactlyOnceWith({
      name: "Local flow",
      description: undefined,
      nodes: [{ id: "trigger" }],
      edges: [],
      trigger: "manual",
      runtime: "workflow",
    });
    await attempt();
    expect(create).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledExactlyOnceWith(false);
  } finally {
    await act(async () => root.unmount());
  }
});

it("keeps the keyboard closed and offers a visible close action on a phone", async () => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: true })),
  );
  request.mockResolvedValue({ nodeTypes: [] });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const close = vi.fn();
  try {
    await act(async () => {
      root.render(
        <SWRConfig
          value={{ provider: () => new Map(), shouldRetryOnError: false }}
        >
          <CreateWorkflowDialog
            open
            onOpenChange={close}
            onCreateWorkflow={vi.fn()}
          />
        </SWRConfig>,
      );
    });
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(document.activeElement).toBe(dialog.querySelector("h2"));
    expect(document.activeElement).not.toBe(dialog.querySelector("input"));
    const closeButton = Array.from(dialog.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "Close",
    )!;
    expect(closeButton).toBeTruthy();
    await act(async () => closeButton.click());
    expect(close).toHaveBeenCalledWith(false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
