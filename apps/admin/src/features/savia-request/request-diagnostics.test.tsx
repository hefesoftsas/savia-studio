import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { RequestRun } from "./types";
import { RequestDiagnostics } from "./request-diagnostics";
const { selectionAi } = vi.hoisted(() => ({
  selectionAi: vi.fn(async (_client: unknown, _input: { text: string }) =>
    JSON.stringify({
      explanation: "Normaliza el mapping y vuelve a simular.",
      repair: "normalize-output-mappings",
    }),
  ),
}));
vi.mock("@/features/pages/selection-ai-request", () => ({
  requestSelectionAI: selectionAi,
}));

vi.mock("@/features/assistant/assistant-context", () => ({
  useAppServices: () => ({ apiClient: {} }),
}));
afterEach(cleanup);
function show(stepId?: string) {
  const inspect = vi.fn();
  const run = {
    steps: [{ stepId, name: "Lookup", status: "failed", httpStatus: 404 }],
  } as RequestRun;
  render(
    <RequestDiagnostics
      run={run}
      steps={[
        { id: "second", name: "Lookup" },
        { id: "first", name: "Lookup" },
      ]}
      onInspect={inspect}
      disabled={false}
    />,
  );
  return inspect;
}
it("follows the failed step id after reordering", () => {
  const inspect = show("first");
  fireEvent.click(screen.getByRole("button", { name: "Revisar paso" }));
  expect(inspect).toHaveBeenCalledWith(1);
});
it.each(["deleted", undefined])(
  "avoids guessing a missing or ambiguous step (%s)",
  (id) => {
    show(id);
    expect(screen.queryByRole("button", { name: "Revisar paso" })).toBeNull();
    expect(screen.getByText(/paso original/)).toBeVisible();
  },
);
it("requires review and applies only the locally generated mapping patch", async () => {
  const repair = vi.fn();
  const run = {
    mode: "mock",
    steps: [
      { stepId: "first", name: "Lookup", status: "failed", durationMs: 1 },
    ],
  } as RequestRun;
  render(
    <RequestDiagnostics
      run={run}
      steps={[
        {
          id: "first",
          name: "Lookup",
          method: "GET",
          url: "https://example.test/{{ id }}",
          headers: { Authorization: "private-auth-value" },
          body: "{}",
          outputs: [
            { key: " resultId ", path: " data.id " },
            { key: "resultId", path: "data.id" },
          ],
        },
      ]}
      onInspect={() => {}}
      onRepair={repair}
      disabled={false}
    />,
  );
  selectionAi.mockResolvedValueOnce(
    JSON.stringify({ explanation: "Aviso seguro.", repair: "arbitrary-patch" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Sugerir corrección con IA" }),
  );
  expect(await screen.findByText("Aviso seguro.")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Aplicar al borrador" }),
  ).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "Sugerir corrección con IA" }),
  );
  expect(
    await screen.findByText("Normaliza el mapping y vuelve a simular."),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Aplicar al borrador" }),
  ).toBeVisible();
  const request = JSON.parse(selectionAi.mock.calls.at(-1)?.[1]?.text ?? "{}");
  expect(request.repairOptions).toContain("normalize-output-mappings");
  expect(JSON.stringify(request)).not.toMatch(
    /private-auth-value|resultId|data\.id/,
  );
  fireEvent.click(screen.getByRole("button", { name: "Aplicar al borrador" }));
  expect(repair).toHaveBeenCalledWith(0, {
    outputs: [{ key: "resultId", path: "data.id" }],
  });
});

it("offers a local repair without calling a model or applying a patch before approval", () => {
  const repair = vi.fn();
  selectionAi.mockClear();
  render(
    <RequestDiagnostics
      run={
        {
          mode: "mock",
          steps: [{ stepId: "lookup", status: "failed", httpStatus: 500 }],
        } as RequestRun
      }
      steps={[
        {
          id: "lookup",
          name: "Lookup",
          checks: [{ kind: "status", path: "$status", expected: "200" }],
          mock: { status: 500, body: "{}", contentType: "application/json" },
        },
      ]}
      onInspect={() => {}}
      onRepair={repair}
      disabled={false}
    />,
  );
  fireEvent.click(screen.getByText("Diagnosticar con IA simulada"));
  expect(selectionAi).not.toHaveBeenCalled();
  expect(repair).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Aplicar al borrador"));
  expect(repair).toHaveBeenCalledWith(0, {
    mock: { status: 200, body: "{}", contentType: "application/json" },
  });
});
