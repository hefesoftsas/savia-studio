import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSafeHistoryCsv, HistoryPanel } from "./history-panel";
import type { RequestRun } from "./types";

const runs: RequestRun[] = [
  {
    id: "live-failed",
    flowId: "flow",
    mode: "live",
    status: "failed",
    createdAt: "2026-12-10T12:00:00.000Z",
    versionId: null,
    error: "El proveedor rechazó la solicitud.",
    steps: [
      {
        name: "Consultar póliza",
        status: "failed",
        durationMs: 1532,
        httpStatus: 502,
        error: "Gateway no disponible",
      },
    ],
    result: null,
  },
  {
    id: "mock-success",
    flowId: "flow",
    mode: "mock",
    status: "success",
    createdAt: "2026-12-10T11:00:00.000Z",
    versionId: null,
    steps: [
      { name: "Validar entrada", status: "success", durationMs: 80 },
      { name: "Consultar póliza", status: "success", durationMs: 920 },
    ],
    result: {},
  },
];

afterEach(cleanup);

describe("HistoryPanel", () => {
  it("filters execution history by status and mode", () => {
    render(
      <HistoryPanel
        onRefresh={vi.fn()}
        onSelect={vi.fn()}
        runs={runs}
        working={false}
      />,
    );

    expect(screen.getByText("Completado")).toBeVisible();
    expect(screen.getByRole("cell", { name: "Completado" })).toBeVisible();
    expect(screen.getByText("No completado")).toBeVisible();

    fireEvent.change(screen.getByLabelText("Filtrar por estado"), {
      target: { value: "failed" },
    });
    fireEvent.change(screen.getByLabelText("Filtrar por modo"), {
      target: { value: "live" },
    });

    expect(screen.getByText("No completado")).toBeVisible();
    expect(screen.queryByText("Completado")).not.toBeInTheDocument();
    expect(screen.getByText(/El proveedor rechazó la solicitud/)).toBeVisible();
  });

  it("shows duration details and selects an execution", () => {
    const onSelect = vi.fn();
    render(
      <HistoryPanel
        onRefresh={vi.fn()}
        onSelect={onSelect}
        runs={runs}
        working={false}
      />,
    );

    const failedRun = screen.getByText("No completado").closest("tr");
    expect(failedRun).not.toBeNull();
    expect(within(failedRun!).getByText(/1\.53 s en total/)).toBeVisible();
    expect(
      within(failedRun!).getByText(/Falló Consultar póliza/),
    ).toBeVisible();

    fireEvent.click(within(failedRun!).getByText("Ver pasos y duraciones"));
    expect(within(failedRun!).getByText("Gateway no disponible")).toBeVisible();
    expect(
      within(failedRun!).getByText(/1\.53 s.*HTTP 502.*Fallido/),
    ).toBeVisible();

    fireEvent.click(
      within(failedRun!).getByRole("button", { name: "Ver resultado" }),
    );
    expect(onSelect).toHaveBeenCalledWith(runs[0]);
  });

  it("summarizes availability and duration and compares two selected results", () => {
    const comparedRuns = [
      { ...runs[0]!, result: { status: "old", count: 1 } },
      { ...runs[1]!, result: { status: "new", count: 1, active: true } },
    ];
    render(
      <HistoryPanel
        onRefresh={vi.fn()}
        onSelect={vi.fn()}
        runs={comparedRuns}
        working={false}
      />,
    );

    expect(screen.getByText("50%")).toBeVisible();
    expect(screen.getByText("1.27 s")).toBeVisible();
    const compareBoxes = screen.getAllByRole("checkbox", {
      name: /Comparar ejecución/,
    });
    fireEvent.click(compareBoxes[0]!);
    fireEvent.click(compareBoxes[1]!);

    expect(
      screen.getByRole("heading", { name: "Comparación de resultados" }),
    ).toBeVisible();
    expect(screen.getByText(/\$\.status/).closest("tr")).toHaveTextContent(
      "old",
    );
    expect(screen.getByText(/\$\.active/).closest("tr")).toHaveTextContent(
      "true",
    );
  });

  it("orders compared results by execution time, regardless of selection order", () => {
    const older = { ...runs[1]!, result: { revision: "older" } };
    const newer = { ...runs[0]!, result: { revision: "newer" } };
    render(
      <HistoryPanel
        onRefresh={vi.fn()}
        onSelect={vi.fn()}
        runs={[newer, older]}
        working={false}
      />,
    );

    const compareBoxes = screen.getAllByRole("checkbox", {
      name: /Comparar ejecución/,
    });
    fireEvent.click(compareBoxes[0]!);
    fireEvent.click(compareBoxes[1]!);

    const comparison = screen.getByRole("region", {
      name: "Comparación de resultados",
    });
    const revisionRow = within(comparison).getByRole("row", {
      name: /\$\.revision/,
    });
    expect(within(revisionRow).getAllByRole("cell")[0]).toHaveTextContent(
      '"older"',
    );
    expect(within(revisionRow).getAllByRole("cell")[1]).toHaveTextContent(
      '"newer"',
    );
  });

  it("shows an accessible empty state when filters have no matches", () => {
    render(
      <HistoryPanel
        onRefresh={vi.fn()}
        onSelect={vi.fn()}
        runs={runs}
        working={false}
      />,
    );

    fireEvent.change(screen.getByLabelText("Filtrar por estado"), {
      target: { value: "success" },
    });
    fireEvent.change(screen.getByLabelText("Filtrar por modo"), {
      target: { value: "live" },
    });

    expect(screen.getByRole("status")).toHaveTextContent(
      "No hay ejecuciones que coincidan con estos filtros.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Limpiar filtros" }));
    expect(
      screen.getAllByRole("button", { name: "Ver resultado" }),
    ).toHaveLength(2);
  });

  it("distinguishes running executions from failures", () => {
    const runningRun: RequestRun = {
      ...runs[0]!,
      id: "running",
      status: "running",
    };
    render(
      <HistoryPanel
        onRefresh={vi.fn()}
        onSelect={vi.fn()}
        runs={[runningRun, runs[0]!]}
        working={false}
      />,
    );

    expect(screen.getAllByText("En curso")).toHaveLength(2);
    expect(screen.getAllByText("No completado")).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Filtrar por estado"), {
      target: { value: "running" },
    });
    expect(screen.getAllByText("En curso")).toHaveLength(2);
    expect(screen.queryByText("No completado")).not.toBeInTheDocument();
  });

  it("shows initial loading and error feedback in the empty history", () => {
    const { rerender } = render(
      <HistoryPanel
        loadState="loading"
        onRefresh={vi.fn()}
        onSelect={vi.fn()}
        runs={[]}
        working
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Cargando historial");
    rerender(
      <HistoryPanel
        loadState="error"
        onRefresh={vi.fn()}
        onSelect={vi.fn()}
        runs={[]}
        working={false}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "No se pudo cargar el historial",
    );
  });

  it("searches saved runs and loads older pages on request", async () => {
    const onLoadMore = vi.fn().mockResolvedValue(undefined);
    render(
      <HistoryPanel
        onRefresh={vi.fn()}
        onSelect={vi.fn()}
        onLoadMore={onLoadMore}
        hasMore
        runs={runs}
        working={false}
      />,
    );
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Buscar en el historial" }),
      {
        target: { value: "mock-success" },
      },
    );
    expect(
      screen.getAllByRole("button", { name: "Ver resultado" }),
    ).toHaveLength(1);
    expect(screen.getByText("1 de 2 ejecuciones")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Cargar ejecuciones anteriores" }),
    );
    await vi.waitFor(() => expect(onLoadMore).toHaveBeenCalledOnce());
  });

  it("exports an allowlisted CSV and neutralizes spreadsheet formulas", () => {
    const csv = buildSafeHistoryCsv([
      { ...runs[0]!, id: '=IMPORTDATA("x")', error: "secret response body" },
    ]);
    expect(csv).toContain('\'=IMPORTDATA(""x"")');
    expect(csv).not.toContain("secret response body");
    expect(csv).not.toContain("Gateway no disponible");
  });

  it("compares timing by environment and alerts on failures and slow runs", () => {
    const environmentRuns = [
      { ...runs[0]!, environment: "development" as const },
      { ...runs[1]!, environment: "production" as const },
      {
        ...runs[1]!,
        id: "slow-run",
        environment: "test" as const,
        steps: [{ name: "Slow", status: "success", durationMs: 6000 }],
      },
    ];
    render(
      <HistoryPanel
        onRefresh={vi.fn()}
        onSelect={vi.fn()}
        runs={environmentRuns}
        working={false}
      />,
    );
    const metrics = screen.getByText("Duración promedio por entorno");
    fireEvent.click(metrics);
    const timing = within(metrics.closest("details")!);
    expect(timing.getByText(/Desarrollo/).parentElement).toHaveTextContent(
      "1.53 s promedio",
    );
    expect(timing.getByText(/Pruebas/).parentElement).toHaveTextContent(
      "6.00 s promedio",
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "superaron el umbral de 5.00 s",
    );
  });

  it("keeps the refresh action accessible while working", () => {
    const onRefresh = vi.fn();
    render(
      <HistoryPanel
        onRefresh={onRefresh}
        onSelect={vi.fn()}
        runs={[]}
        working
      />,
    );

    const refresh = screen.getByRole("button", { name: "Actualizar" });
    expect(refresh).toBeDisabled();
    fireEvent.click(refresh);
    expect(onRefresh).not.toHaveBeenCalled();
    expect(screen.getByText("Aún no hay ejecuciones")).toBeVisible();
  });
});

it("includes base timing and finds translated environment names", () => {
  render(
    <HistoryPanel
      runs={[runs[0]!, { ...runs[1]!, environment: "production" }]}
      working={false}
      onRefresh={vi.fn()}
      onSelect={vi.fn()}
    />,
  );
  const metrics = screen.getByText("Duración promedio por entorno");
  fireEvent.click(metrics);
  expect(
    within(metrics.closest("details")!).getByText("Base").parentElement,
  ).toHaveTextContent("1.53 s promedio");
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "Producción" },
  });
  expect(screen.getByRole("cell", { name: "Completado" })).toBeVisible();
  expect(screen.queryByRole("cell", { name: /^No completado/ })).toBeNull();
  fireEvent.click(screen.getByText("Limpiar filtros"));
  expect(screen.getByRole("searchbox")).toHaveValue("");
  expect(screen.getByRole("cell", { name: /^No completado/ })).toBeVisible();
});
