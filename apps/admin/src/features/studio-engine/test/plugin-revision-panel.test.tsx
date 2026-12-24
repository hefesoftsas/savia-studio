// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PluginRevisionPanel } from "../plugin-revision-panel";
import type { HistoricalDraft } from "../plugin-project-session";
import { render } from "./locale-test-render";

afterEach(cleanup);

it("keeps a requested visual revision open when a pending edit finishes saving", async () => {
  const row = {
    version: 2,
    origin: "visual" as const,
    kind: "diff" as const,
    bytes: 289,
    changedFiles: ["entry.tsx"],
    createdAt: "2026-01-02T09:00:00Z",
    restoredFrom: null,
  };
  const files = {
    "entry.tsx": "export function render() {}",
    "savia-extension.json": "{}",
    "preview.json": "{}",
    "store.json": "{}",
  };
  const revision = {
    ...row,
    files: {
      ...files,
      "entry.tsx": "export function render() { return <p>Visual</p> }",
    },
  };
  let finish!: (result: HistoricalDraft) => void;
  const service = {
    list: vi.fn().mockResolvedValue({ data: [row], nextBefore: null }),
    read: vi.fn(
      () =>
        new Promise<HistoricalDraft>((resolve) => {
          finish = resolve;
        }),
    ),
    flush: vi.fn(),
    commit: vi.fn(),
  };
  const onPreview = vi.fn();
  const panel = (version: number) => (
    <PluginRevisionPanel
      service={service}
      files={files}
      locked={false}
      savedVersion={version}
      hasProposal={true}
      onPreview={onPreview}
      onCompare={vi.fn()}
      onRestore={vi.fn()}
    />
  );
  const { rerender } = render(panel(3));
  fireEvent.click(
    await screen.findByRole("button", {
      name: /Versión 2.*Edición visual.*289 B/,
    }),
  );
  rerender(panel(4));
  expect(service.read).toHaveBeenCalledWith(2);
  await act(async () => finish(revision));
  fireEvent.click(
    await screen.findByRole("button", { name: "Probar versión" }),
  );
  expect(onPreview).toHaveBeenCalledWith(revision);
  expect(service.commit).not.toHaveBeenCalled();
  expect(service.list).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Todas las versiones" }));
  await waitFor(() => expect(service.list).toHaveBeenCalledTimes(2));
});
