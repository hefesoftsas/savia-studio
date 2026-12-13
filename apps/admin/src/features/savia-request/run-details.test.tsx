import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { RunDetails } from "./run-details";

afterEach(cleanup);

it("inspects cache hits and searches without truncating the copied JSON", async () => {
  const user = userEvent.setup();
  const response = { name: "Alpha", count: 2 };
  render(
    <RunDetails
      run={{
        id: "one",
        flowId: "lookup",
        createdAt: "2026-10-12T00:00:00Z",
        versionId: null,
        mode: "live",
        status: "success",
        result: null,
        steps: [
          {
            name: "Search",
            status: "success",
            durationMs: 12,
            httpStatus: 200,
            extracted: ["reference"],
            cacheStatus: "hit",
            cacheAgeMs: 2500,
            responseJson: response,
          },
        ],
      }}
    />,
  );
  expect(
    screen.getByText(/Respuesta en caché · Antigüedad: 2 s/),
  ).toBeVisible();
  expect(screen.getByText(/Variables extraídas:/)).toBeVisible();
  expect(screen.getByText("reference")).toBeVisible();
  expect(screen.queryByText(/Alpha/)).toBeNull();
  await user.click(screen.getByText("Ver respuesta JSON"));
  const search = await screen.findByRole("searchbox");
  await user.type(search, "ALPHA");
  expect(screen.getByText(/Alpha/)).not.toHaveTextContent("count");
  await user.click(
    screen.getByRole("button", { name: "Copiar JSON completo" }),
  );
  expect(await navigator.clipboard.readText()).toBe(
    JSON.stringify(response, null, 2),
  );
  await user.type(search, "x");
  expect(screen.getByRole("status")).toHaveTextContent("Sin coincidencias");
});

it("shows recorded timing and safe step relationships without values or secret names", () => {
  render(
    <RunDetails
      run={{
        id: "trace-run",
        flowId: "lookup",
        createdAt: "2026-10-12T00:00:00Z",
        versionId: null,
        mode: "live",
        status: "failed",
        result: null,
        steps: [
          {
            stepId: "first",
            name: "Load record",
            status: "success",
            durationMs: 28,
            startedAt: "2026-10-12T00:00:00.010Z",
            endedAt: "2026-10-12T00:00:00.038Z",
            producedVariables: ["recordId", "access_token"],
          },
          {
            stepId: "second",
            name: "Confirm record",
            status: "failed",
            durationMs: 5,
            startedAt: "2026-10-12T00:00:00.040Z",
            endedAt: "2026-10-12T00:00:00.045Z",
            dependencyStepIds: ["first"],
            usedVariables: ["recordId", "password"],
            error: "Provider rejected request.",
          },
        ],
      }}
    />,
  );
  expect(screen.getByText("Depende de: Load record")).toBeVisible();
  expect(screen.getByText(/Variables referenciadas:/)).toBeVisible();
  expect(screen.getByText(/Variables generadas:/)).toBeVisible();
  expect(screen.getAllByText("recordId")).toHaveLength(2);
  expect(screen.queryByText(/access_token|password/)).toBeNull();
  expect(screen.getAllByText(/Inicio:/).length).toBeGreaterThan(0);
});

it("shows sanitized network timing and safe response previews", async () => {
  const user = userEvent.setup();
  render(
    <RunDetails
      run={{
        id: "debug-run",
        flowId: "lookup",
        createdAt: "2026-10-12T00:00:00Z",
        versionId: null,
        mode: "live",
        status: "success",
        result: null,
        steps: [
          {
            name: "Fetch page",
            status: "success",
            durationMs: 120,
            debug: {
              method: "GET",
              origin: "https://example.test",
              headerNames: ["accept", "authorization"],
              requestBytes: 80,
              responseBytes: 12,
              contentType: "text/html",
              headersMs: 30,
            },
            textPreview: "<h1>Example</h1>",
          },
        ],
      }}
    />,
  );
  await user.click(screen.getByText("Consola de red (sanitizada)"));
  expect(screen.getByText(/accept, authorization/)).toBeVisible();
  expect(
    screen.getByText("Los valores de las cabeceras se ocultan."),
  ).toBeVisible();
  expect(screen.getByText("<h1>Example</h1>")).toBeVisible();
  expect(document.querySelector("h1")).toBeNull();
});

it("alerts on failed and slow executions", () => {
  render(
    <RunDetails
      run={{
        id: "slow-failed",
        flowId: "lookup",
        createdAt: "2026-10-12T00:00:00Z",
        versionId: null,
        mode: "live",
        status: "failed",
        result: null,
        steps: [{ name: "Slow", status: "failed", durationMs: 6000 }],
      }}
    />,
  );
  expect(screen.getByRole("alert")).toHaveTextContent("la ejecución falló");
  expect(screen.getByRole("alert")).toHaveTextContent("ejecución lenta");
});

it("compares the share of step time and keeps failed responses readable", () => {
  render(
    <RunDetails
      run={{
        id: "timing",
        flowId: "lookup",
        mode: "mock",
        status: "failed",
        createdAt: "2026-01-01T00:00:00Z",
        versionId: null,
        result: null,
        steps: [
          {
            name: "Lookup",
            status: "success",
            durationMs: 200,
            httpStatus: 200,
          },
          {
            name: "Confirm",
            status: "failed",
            durationMs: 600,
            httpStatus: 409,
            error: "Duplicate",
          },
        ],
      }}
    />,
  );
  expect(
    screen.getByRole("img", { name: "Lookup · 25 % del tiempo en pasos" }),
  ).toBeVisible();
  expect(
    screen.getByRole("img", { name: "Confirm · 75 % del tiempo en pasos" }),
  ).toBeVisible();
  expect(screen.getByText("HTTP 409")).toBeVisible();
  expect(screen.getByText("Duplicate")).toBeVisible();
});
