// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { ApiClient } from "@/api/api-client";
import type { AuthPermissions } from "@/auth/auth-session";
import { rotateSessionScope } from "@/auth/session-scope";
import {
  CollectionOutboxDiagnostics,
  canDiagnoseCollectionOutbox,
  validCollectionRecoveryReason,
} from "./collection-outbox-diagnostics";

const state = vi.hoisted(() => ({
  permissions: undefined as AuthPermissions | undefined,
  locale: "es",
}));
vi.mock("ra-core", () => ({
  usePermissions: () => ({ permissions: state.permissions, isPending: false }),
  useLocaleState: () => [state.locale],
}));
afterEach(() => {
  cleanup();
  state.permissions = undefined;
  state.locale = "es";
});

function permissions(tenantId: number, role: string): AuthPermissions {
  return {
    canManageIdentity: false,
    canReadDocuments: true,
    canExecuteCommands: true,
    memberships: [{ tenantId, role }],
  };
}
const result = (id: string, nextCursor: string | null = null) => ({
  pending: 2,
  failed: 1,
  oldestPendingAgeMs: 60_000,
  oldestFailedAgeMs: 120_000,
  failures: [
    {
      id,
      collection: "contacts",
      operation: "created",
      attempts: 20,
      ageMs: 120_000,
      cause: { category: "admission_rejected", httpStatus: 503 },
    },
  ],
  nextCursor,
  recovery: "blocked",
});
const authSession = { getPermissions: async () => state.permissions! };
const client = (get: unknown, post: unknown = vi.fn()) =>
  ({ get, post }) as unknown as ApiClient;
const reviewResult = (id = "first") => {
  const base = result(id);
  return {
    ...base,
    recovery: "review",
    failures: base.failures.map((failure) => ({
      ...failure,
      reviewable: true,
    })),
  };
};

it("only offers diagnostics to administrators of the selected workspace", () => {
  expect(canDiagnoseCollectionOutbox(permissions(101, "viewer"), 101)).toBe(
    false,
  );
  expect(
    canDiagnoseCollectionOutbox(permissions(101, "agency_admin"), 102),
  ).toBe(false);
  expect(
    canDiagnoseCollectionOutbox(
      { ...permissions(101, "viewer"), canManageIdentity: true },
      102,
    ),
  ).toBe(true);
  state.permissions = permissions(101, "viewer");
  const get = vi.fn();
  render(
    <CollectionOutboxDiagnostics
      tenantId={101}
      client={client(get)}
      authSession={authSession}
    />,
  );
  expect(screen.queryByRole("button")).toBeNull();
  expect(get).not.toHaveBeenCalled();
});

it("loads on demand, pages, refreshes and translates operator messages", async () => {
  state.permissions = permissions(101, "tenant_admin");
  state.locale = "pt";
  const get = vi
    .fn()
    .mockResolvedValueOnce(result("first", "cursor"))
    .mockResolvedValueOnce(result("second"))
    .mockResolvedValueOnce(result("refreshed"));
  const user = userEvent.setup();
  render(
    <CollectionOutboxDiagnostics
      tenantId={101}
      client={client(get)}
      authSession={authSession}
    />,
  );
  expect(get).not.toHaveBeenCalled();
  await user.click(
    await screen.findByRole("button", { name: "Diagnóstico de eventos" }),
  );
  expect(await screen.findByText("Evento first")).toBeInTheDocument();
  expect(screen.getByText("Admissão rejeitada (HTTP 503)")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Próxima página" }));
  expect(await screen.findByText("Evento second")).toBeInTheDocument();
  expect(get.mock.calls[1][0]).toContain("cursor=cursor");
  await user.click(
    screen.getByRole("button", { name: "Atualizar diagnóstico" }),
  );
  expect(await screen.findByText("Evento refreshed")).toBeInTheDocument();
  expect(get.mock.calls[2][0]).not.toContain("cursor=");
  expect(
    screen.getByRole("button", { name: "Página anterior" }),
  ).toBeDisabled();
});

it("rejects a malformed diagnostic response and recovers on refresh", async () => {
  state.permissions = permissions(101, "tenant_admin");
  const get = vi
    .fn()
    .mockResolvedValueOnce({ ...result("invalid-row"), failed: -1 })
    .mockResolvedValueOnce(result("valid-row"));
  const user = userEvent.setup();
  render(
    <CollectionOutboxDiagnostics
      tenantId={101}
      client={client(get)}
      authSession={authSession}
    />,
  );
  await user.click(
    await screen.findByRole("button", { name: "Diagnóstico de eventos" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "No se pudo cargar el diagnóstico",
  );
  expect(screen.queryByText(/invalid-row/)).toBeNull();
  await user.click(
    screen.getByRole("button", { name: "Actualizar diagnóstico" }),
  );
  expect(await screen.findByText("Evento valid-row")).toBeInTheDocument();
  expect(get).toHaveBeenCalledTimes(2);
});

it("discards a previous workspace response and hides raw errors", async () => {
  state.permissions = {
    ...permissions(101, "agency_admin"),
    canManageIdentity: true,
  };
  let resolveOld!: (value: unknown) => void;
  const get = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
    )
    .mockRejectedValueOnce(new Error("secret access token"));
  const api = client(get);
  const user = userEvent.setup();
  const view = render(
    <CollectionOutboxDiagnostics
      tenantId={101}
      client={api}
      authSession={authSession}
    />,
  );
  await user.click(
    await screen.findByRole("button", { name: "Diagnóstico de eventos" }),
  );
  const signal = get.mock.calls[0][1].signal as AbortSignal;
  view.rerender(
    <CollectionOutboxDiagnostics
      tenantId={102}
      client={api}
      authSession={authSession}
    />,
  );
  expect(signal.aborted).toBe(true);
  resolveOld(result("old-workspace"));
  await user.click(
    await screen.findByRole("button", { name: "Diagnóstico de eventos" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "No se pudo cargar el diagnóstico",
  );
  await waitFor(() =>
    expect(screen.queryByText(/old-workspace|secret access token/)).toBeNull(),
  );
  expect(get.mock.calls[1][0]).toContain("tenant%3A102");
});

async function openReview(
  get: ReturnType<typeof vi.fn>,
  post: ReturnType<typeof vi.fn>,
) {
  state.permissions = {
    ...permissions(101, "tenant_admin"),
    canManageIdentity: true,
  };
  const user = userEvent.setup();
  const api = client(get, post);
  const view = render(
    <CollectionOutboxDiagnostics
      tenantId={101}
      client={api}
      authSession={authSession}
    />,
  );
  await user.click(
    await screen.findByRole("button", { name: "Diagnóstico de eventos" }),
  );
  await user.click(
    await screen.findByRole("button", {
      name: "Revisar recuperación de first",
    }),
  );
  return { user, api, view };
}

it("keeps review in a keyboard-accessible dialog and clears canceled input", async () => {
  const post = vi.fn();
  const { user } = await openReview(
    vi.fn().mockResolvedValue(reviewResult()),
    post,
  );
  expect(
    screen.getByRole("dialog", { name: "Revisar recuperación" }),
  ).toBeInTheDocument();
  const input = screen.getByRole("textbox", { name: "Motivo del operador" });
  await user.type(input, "Causa corregida y caso revisado");
  await user.click(screen.getByRole("checkbox"));
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  const trigger = screen.getByRole("button", {
    name: "Revisar recuperación de first",
  });
  await waitFor(() => expect(trigger).toHaveFocus());
  await user.click(trigger);
  expect(screen.getByRole("textbox")).toHaveValue("");
  expect(screen.getByRole("checkbox")).not.toBeChecked();
  expect(post).not.toHaveBeenCalled();
});

it("requires both capabilities and keeps legacy diagnostics available", async () => {
  state.permissions = permissions(101, "tenant_admin");
  const legacy = result("legacy");
  const { recovery: _recovery, ...withoutCapability } = legacy;
  const get = vi
    .fn()
    .mockResolvedValueOnce(withoutCapability)
    .mockResolvedValueOnce({ ...reviewResult("blocked"), recovery: "blocked" })
    .mockResolvedValueOnce({
      ...reviewResult("not-reviewable"),
      failures: [
        { ...legacy.failures[0], id: "not-reviewable", reviewable: false },
      ],
    });
  const post = vi.fn();
  const user = userEvent.setup();
  render(
    <CollectionOutboxDiagnostics
      tenantId={101}
      client={client(get, post)}
      authSession={authSession}
    />,
  );
  await user.click(
    await screen.findByRole("button", { name: "Diagnóstico de eventos" }),
  );
  expect(await screen.findByText("Evento legacy")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /Revisar recuperación/ }),
  ).toBeNull();
  await user.click(
    screen.getByRole("button", { name: "Actualizar diagnóstico" }),
  );
  expect(await screen.findByText("Evento blocked")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /Revisar recuperación/ }),
  ).toBeNull();
  await user.click(
    screen.getByRole("button", { name: "Actualizar diagnóstico" }),
  );
  expect(await screen.findByText("Evento not-reviewable")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /Revisar recuperación/ }),
  ).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it("validates the operator reason and confirms a single reviewed request", async () => {
  expect(validCollectionRecoveryReason("   short   ")).toBe(false);
  expect(validCollectionRecoveryReason("reason\nwith newline")).toBe(false);
  expect(validCollectionRecoveryReason("reason\u007fwith control")).toBe(false);
  expect(validCollectionRecoveryReason("x".repeat(501))).toBe(false);
  expect(validCollectionRecoveryReason("  Valid operator reason  ")).toBe(true);
  let complete!: (value: unknown) => void;
  const post = vi.fn(
    (..._args: unknown[]) =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  const get = vi
    .fn()
    .mockResolvedValueOnce(reviewResult())
    .mockResolvedValueOnce(result("after"));
  const { user } = await openReview(get, post);
  expect(
    screen.getByText(/puede ejecutar flujos y producir efectos externos/),
  ).toBeInTheDocument();
  const confirm = screen.getByRole("button", {
    name: "Recuperar evento una vez",
  });
  expect(confirm).toBeDisabled();
  await user.type(
    screen.getByRole("textbox", { name: "Motivo del operador" }),
    "  Valid operator reason  ",
  );
  expect(confirm).toBeDisabled();
  await user.click(
    screen.getByRole("checkbox", {
      name: "He revisado el evento y sus posibles efectos.",
    }),
  );
  expect(confirm).toBeEnabled();
  const form = screen.getByRole("form", { name: "Revisar recuperación" });
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(post).toHaveBeenCalledOnce();
  expect(post).toHaveBeenCalledWith(
    "/v1/savia-flows/collection-outbox/recover",
    { tenant: "tenant:101", eventId: "first", reason: "Valid operator reason" },
    { signal: expect.any(AbortSignal) },
    { expectedSuccessStatus: 200 },
  );
  complete({ outcome: "delivered" });
  expect(
    await screen.findByText("Evento recuperado correctamente."),
  ).toBeInTheDocument();
  expect(await screen.findByText("Evento after")).toBeInTheDocument();
  expect(get).toHaveBeenCalledTimes(2);
});

it.each([
  {
    failure: { status: 409, code: "RECOVERY_BLOCKED", message: "private" },
    message: "La recuperación está bloqueada.",
  },
  {
    failure: { status: 503, code: "RECOVERY_UNCONFIRMED", message: "private" },
    message: "No se pudo confirmar la recuperación.",
  },
  {
    failure: new Error("private network detail"),
    message: "No se pudo confirmar la recuperación.",
  },
  {
    failure: { status: 403, code: "FORBIDDEN", message: "private" },
    message: "No se pudo solicitar la recuperación.",
  },
])(
  "reports $message and prevents another attempt",
  async ({ failure, message }) => {
    const get = vi.fn().mockResolvedValue(reviewResult());
    const post = vi.fn().mockRejectedValue(failure);
    const { user } = await openReview(get, post);
    await user.type(
      screen.getByRole("textbox", { name: "Motivo del operador" }),
      "Reviewed with operator",
    );
    await user.click(screen.getByRole("checkbox"));
    await user.click(
      screen.getByRole("button", { name: "Recuperar evento una vez" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(
      screen.queryByRole("button", { name: "Revisar recuperación de first" }),
    ).toBeNull();
    expect(screen.queryByText(/private/)).toBeNull();
    expect(post).toHaveBeenCalledOnce();
  },
);

it.each(["workspace", "session"] as const)(
  "ignores a late recovery response after changing %s",
  async (change) => {
    let complete!: (value: unknown) => void;
    const post = vi.fn(
      (..._args: unknown[]) =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const get = vi.fn().mockResolvedValue(reviewResult());
    const { user, api, view } = await openReview(get, post);
    await user.type(
      screen.getByRole("textbox", { name: "Motivo del operador" }),
      "Reviewed with operator",
    );
    await user.click(screen.getByRole("checkbox"));
    await user.click(
      screen.getByRole("button", { name: "Recuperar evento una vez" }),
    );
    const signal = (post.mock.calls[0][2] as { signal: AbortSignal }).signal;
    if (change === "workspace") {
      view.rerender(
        <CollectionOutboxDiagnostics
          tenantId={102}
          client={api}
          authSession={authSession}
        />,
      );
    } else {
      act(() => rotateSessionScope("principal-change"));
    }
    expect(signal.aborted).toBe(true);
    complete({ outcome: "delivered" });
    await user.click(
      await screen.findByRole("button", { name: "Diagnóstico de eventos" }),
    );
    expect(await screen.findByText("Evento first")).toBeInTheDocument();
    expect(screen.queryByText("Evento recuperado correctamente.")).toBeNull();
    expect(get.mock.calls.at(-1)?.[0]).toContain(
      change === "workspace" ? "tenant%3A102" : "tenant%3A101",
    );
  },
);
