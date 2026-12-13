import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CollectionRunner } from "./collection-runner";
import type { SaviaRequestApi } from "./savia-request-api";
import type { FlowSummary, RequestFlow, RequestRun } from "./types";

const step = {
  id: "request",
  name: "Request",
  url: "https://example.test",
  method: "GET",
  headers: {},
  body: "",
  bodyType: "none",
  pre: "",
  post: "",
};
const profile: RequestFlow = {
  id: "profile",
  name: "Profile",
  description: "",
  input: { userId: "", accessToken: "" },
  variables: [],
  versions: [],
  steps: [step],
};
const login: RequestFlow = {
  id: "login",
  name: "Login",
  description: "",
  input: { user: "" },
  variables: [],
  versions: [],
  steps: [step],
};
const summaries: FlowSummary[] = [
  { id: "profile", name: "Profile", steps: [step] },
  { id: "login", name: "Login", steps: [step] },
];

function renderRunner({ run }: { run: ReturnType<typeof vi.fn> }) {
  const api = {
    readFlow: vi.fn(async (id: string) => (id === "login" ? login : profile)),
    run,
  } as unknown as SaviaRequestApi;
  const onFinish = vi.fn();
  render(
    <CollectionRunner
      flows={summaries}
      api={api}
      working={false}
      onFinish={onFinish}
    />,
  );
  return { api, onFinish };
}

afterEach(cleanup);

describe("CollectionRunner", () => {
  it("runs dataset cases in dependency order and maps source outputs into target inputs", async () => {
    const user = userEvent.setup();
    const run = vi.fn(
      async (_id: string, _mode: "mock", input: Record<string, string>) =>
        ({
          status: "success",
          result:
            _id === "login"
              ? { credentials: { token: `token-${input.user}` } }
              : {},
        }) as unknown as RequestRun,
    );
    const { api } = renderRunner({ run });
    await user.click(screen.getByRole("checkbox", { name: "Profile" }));
    await user.click(screen.getByRole("checkbox", { name: "Login" }));
    await user.upload(
      screen.getByLabelText("Dataset de prueba"),
      new File(
        [
          JSON.stringify([
            { user: "ada", userId: "1" },
            { user: "grace", userId: "2" },
          ]),
        ],
        "cases.json",
        { type: "application/json" },
      ),
    );
    expect(await screen.findByText(/cases.json: 2 filas/)).toBeVisible();
    fireEvent.change(
      screen.getByRole("textbox", { name: "Mapeo de dependencias" }),
      {
        target: {
          value:
            '[{"sourceFlowId":"login","sourcePath":"credentials.token","targetFlowId":"profile","targetInput":"accessToken"}]',
        },
      },
    );
    await user.click(screen.getByRole("button", { name: "Simular lote (4)" }));

    await waitFor(() => expect(run).toHaveBeenCalledTimes(4));
    const calls = run.mock.calls;
    expect(calls.map(([id]) => id)).toEqual([
      "login",
      "profile",
      "login",
      "profile",
    ]);
    expect(calls[1]?.[2]).toMatchObject({
      userId: "1",
      accessToken: "token-ada",
    });
    expect(calls[3]?.[2]).toMatchObject({
      userId: "2",
      accessToken: "token-grace",
    });
    expect(api.readFlow).toHaveBeenCalledTimes(2);
  });

  it("aborts an in-flight request and reports the stopped batch", async () => {
    const user = userEvent.setup();
    let signal: AbortSignal | undefined;
    const run = vi.fn(
      (
        _id: string,
        _mode: "mock",
        _input: Record<string, string>,
        options: { signal?: AbortSignal },
      ) => {
        signal = options.signal;
        return new Promise<RequestRun>((_resolve, reject) => {
          signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        });
      },
    );
    const { onFinish } = renderRunner({ run });
    await user.click(screen.getByRole("checkbox", { name: "Login" }));
    await user.click(screen.getByRole("button", { name: "Simular lote (1)" }));
    await waitFor(() => expect(run).toHaveBeenCalledOnce());
    await user.click(screen.getByRole("button", { name: "Detener lote" }));

    expect(await screen.findByText(/Lote detenido/)).toBeVisible();
    expect(signal?.aborted).toBe(true);
    expect(onFinish).toHaveBeenCalledOnce();
  });
});

it("bounds rendering for 10000 flows and retains selections across pages", () => {
  const flows = Array.from({ length: 10000 }, (_, index) => ({
    id: "f" + index,
    name: "Flow " + index,
    steps: [],
  }));
  render(
    <CollectionRunner
      flows={flows}
      api={{} as SaviaRequestApi}
      working={false}
      onFinish={vi.fn()}
    />,
  );
  expect(screen.queryByText("Flow 100")).toBeNull();
  fireEvent.click(screen.getByText("Flow 0"));
  fireEvent.click(screen.getByText("Siguiente"));
  expect(screen.getByText("Flow 100")).toBeVisible();
  expect(screen.queryByText("Flow 0")).toBeNull();
  fireEvent.click(screen.getByText("Anterior"));
  expect(screen.getByLabelText("Flow 0")).toBeChecked();
  fireEvent.click(screen.getByText("Marcar página"));
  fireEvent.click(screen.getByText("Siguiente"));
  fireEvent.click(screen.getByText("Flow 100"));
  fireEvent.click(screen.getByText("Siguiente"));
  fireEvent.click(screen.getByText("Marcar 99 disponibles"));
  expect(screen.getByLabelText("Flow 298")).toBeChecked();
  expect(screen.getByLabelText("Flow 299")).toBeDisabled();
  expect(screen.getByText("Límite alcanzado")).toBeDisabled();
});

it("requires a fresh live opt-in when the workspace environment changes", () => {
  const props = {
    flows: summaries,
    api: {} as SaviaRequestApi,
    working: false,
    onFinish: vi.fn(),
  };
  const { rerender } = render(
    <CollectionRunner {...props} workspaceEnvironment={{ value: undefined }} />,
  );
  const live = screen.getByRole("checkbox", { name: "Ejecutar en modo real" });
  fireEvent.click(live);
  expect(live).toBeChecked();
  rerender(
    <CollectionRunner
      {...props}
      workspaceEnvironment={{ value: "production" }}
    />,
  );
  expect(live).not.toBeChecked();
  expect(screen.queryByLabelText("Entorno")).toBeNull();
});

it("requires explicit removal of an invalid dataset before using saved input", async () => {
  const user = userEvent.setup();
  const run = vi.fn();
  renderRunner({ run });
  await user.click(screen.getByLabelText("Login"));
  const file = screen.getByLabelText("Dataset de prueba") as HTMLInputElement;
  await user.upload(
    file,
    new File(["{"], "broken.json", { type: "application/json" }),
  );
  await screen.findByRole("alert");
  expect(screen.getByText("Simular lote (1)")).toBeDisabled();
  await user.click(screen.getByText("Quitar dataset"));
  expect(file.value).toBe("");
  expect(screen.getByText("Simular lote (1)")).toBeEnabled();
  expect(run).not.toHaveBeenCalled();
});

it("counts failed responses only once and retains a summary on total load failure", async () => {
  const run = vi
    .fn()
    .mockResolvedValue({ status: "failed", error: "Rejected" });
  const { api } = renderRunner({ run });
  fireEvent.click(screen.getByLabelText("Login"));
  fireEvent.click(screen.getByText("Simular lote (1)"));
  expect(
    await screen.findByText("Lote terminado · Correctas 0 · Fallidas 1"),
  ).toBeVisible();
  vi.mocked(api.readFlow).mockRejectedValueOnce(new Error("unavailable"));
  fireEvent.click(screen.getByText("Simular lote (1)"));
  await screen.findByText(/No se pudo cargar/);
  expect(
    screen.getByText("Lote terminado · Correctas 0 · Fallidas 1"),
  ).toBeVisible();
  expect(run).toHaveBeenCalledTimes(1);
});

it("prevents partial real execution when a later flow uses a sample URL", async () => {
  const run = vi.fn().mockResolvedValue({ status: "success" });
  const { api } = renderRunner({ run });
  vi.mocked(api.readFlow)
    .mockResolvedValueOnce(profile)
    .mockResolvedValueOnce({
      ...login,
      steps: [{ ...step, url: "https://example.invalid/orders" }],
    });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  try {
    for (const label of ["Profile", "Login", "Ejecutar en modo real"])
      fireEvent.click(screen.getByLabelText(label));
    fireEvent.click(screen.getByText("Ejecutar lote real (2)"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Login.*destino de ejemplo/,
    );
    expect(run).not.toHaveBeenCalled();
  } finally {
    confirm.mockRestore();
  }
});

it("keeps totals visible beyond the detailed result limit", async () => {
  const user = userEvent.setup();
  const run = vi.fn().mockResolvedValue({ status: "success", result: {} });
  renderRunner({ run });
  fireEvent.click(screen.getByLabelText("Login"));
  await user.upload(
    screen.getByLabelText("Dataset de prueba"),
    new File(
      [
        JSON.stringify(
          Array.from({ length: 251 }, (_, i) => ({ user: String(i) })),
        ),
      ],
      "many.json",
      { type: "application/json" },
    ),
  );
  fireEvent.click(await screen.findByText("Simular lote (251)"));
  expect(
    await screen.findByText("Lote terminado · Correctas 251 · Fallidas 0"),
  ).toBeVisible();
  expect(screen.getByText(/límite de resultados visibles/)).toBeVisible();
});

it("checks URL inputs from every dataset row before sending any real request", async () => {
  const user = userEvent.setup();
  const run = vi.fn().mockResolvedValue({ status: "success" });
  const { api } = renderRunner({ run });
  vi.mocked(api.readFlow).mockResolvedValue({
    ...login,
    input: { endpoint: "https://provider.test" },
    steps: [{ ...step, url: "{{endpoint}}" }],
  });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  try {
    fireEvent.click(screen.getByLabelText("Login"));
    await user.upload(
      screen.getByLabelText("Dataset de prueba"),
      new File(
        [
          JSON.stringify([
            { endpoint: "https://provider.test" },
            { endpoint: "https://example.invalid/second" },
          ]),
        ],
        "urls.json",
        { type: "application/json" },
      ),
    );
    await screen.findByText("Simular lote (2)");
    fireEvent.click(screen.getByLabelText("Ejecutar en modo real"));
    fireEvent.click(screen.getByText("Ejecutar lote real (2)"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /destino de ejemplo/,
    );
    expect(run).not.toHaveBeenCalled();
  } finally {
    confirm.mockRestore();
  }
});

it("reviews sparse rows and prevents unmatched rows from silently sending saved input", async () => {
  const user = userEvent.setup();
  const run = vi.fn().mockResolvedValue({ status: "success" });
  renderRunner({ run });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  try {
    fireEvent.click(screen.getByLabelText("Login"));
    await user.upload(
      screen.getByLabelText("Dataset de prueba"),
      new File(
        [JSON.stringify([...Array(5).fill({ user: "" }), { typo: "last" }])],
        "rows.json",
        { type: "application/json" },
      ),
    );
    await screen.findByText("Simular lote (6)");
    expect(screen.getByRole("columnheader", { name: "typo" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Filas siguientes" }));
    expect(screen.getByText("last")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Filas anteriores" }));
    expect(screen.queryByText("last")).toBeNull();
    fireEvent.click(screen.getByLabelText("Ejecutar en modo real"));
    fireEvent.click(screen.getByText("Ejecutar lote real (6)"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/fila 6/i);
    expect(run).not.toHaveBeenCalled();
  } finally {
    confirm.mockRestore();
  }
});

it("checks mapping targets before starting the first real flow", async () => {
  const run = vi.fn().mockResolvedValue({ status: "success" });
  renderRunner({ run });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  try {
    for (const label of ["Profile", "Login"])
      fireEvent.click(screen.getByLabelText(label));
    fireEvent.change(screen.getByLabelText("Mapeo de dependencias"), {
      target: {
        value: JSON.stringify([
          {
            sourceFlowId: "login",
            sourcePath: "id",
            targetFlowId: "profile",
            targetInput: "missing",
          },
        ]),
      },
    });
    fireEvent.click(screen.getByLabelText("Ejecutar en modo real"));
    fireEvent.click(screen.getByText("Ejecutar lote real (2)"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /destino del mapeo 1/,
    );
    expect(run).not.toHaveBeenCalled();
  } finally {
    confirm.mockRestore();
  }
});

it("requires renewed live consent after changing flows or mappings", () => {
  renderRunner({ run: vi.fn() });
  const live = screen.getByLabelText("Ejecutar en modo real");
  fireEvent.click(live);
  fireEvent.click(screen.getByLabelText("Login"));
  expect(live).not.toBeChecked();
  fireEvent.click(live);
  fireEvent.change(screen.getByLabelText("Mapeo de dependencias"), {
    target: { value: "[]" },
  });
  expect(live).not.toBeChecked();
});
