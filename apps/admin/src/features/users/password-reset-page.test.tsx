import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CoreAdminContext } from "ra-core";
import { afterEach, expect, it, vi } from "vitest";
import { PasswordResetPage } from "./password-reset-page";
import { createAppI18nProvider } from "@/lib/i18nProvider";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState({}, "", "/");
});

it("explains missing or expired reset links and offers a new link", () => {
  window.history.replaceState(
    {},
    "",
    "/auth/reset-password?error=INVALID_TOKEN",
  );
  render(
    <CoreAdminContext i18nProvider={createAppI18nProvider("es")}>
      <PasswordResetPage apiUrl="http://localhost:8787" />
    </CoreAdminContext>,
  );
  expect(screen.getByRole("alert")).toBeVisible();
  expect(
    screen.getByRole("link", { name: /solicitar otro enlace/i }),
  ).toHaveAttribute("href", "http://localhost:8787/api/auth/forgot-password");
  expect(screen.queryByLabelText("Nueva contraseña")).not.toBeInTheDocument();
});

it("requires the same twelve-character password as Better Auth before sending", () => {
  window.history.replaceState({}, "", "/auth/reset-password?token=fixture");
  const fetch = vi.spyOn(globalThis, "fetch");
  render(
    <CoreAdminContext i18nProvider={createAppI18nProvider("es")}>
      <PasswordResetPage apiUrl="http://localhost:8787" />
    </CoreAdminContext>,
  );
  fireEvent.change(screen.getByLabelText("Nueva contraseña"), {
    target: { value: "123456789" },
  });
  fireEvent.change(screen.getByLabelText("Confirmar contraseña"), {
    target: { value: "123456789" },
  });
  fireEvent.submit(
    screen.getByRole("button", { name: "Guardar contraseña" }).closest("form")!,
  );
  expect(screen.getByRole("alert")).toHaveTextContent("12");
  expect(fetch).not.toHaveBeenCalled();
});

it("keeps recovery copy generic and removes the reset token from the address bar", () => {
  window.history.replaceState(
    {},
    "",
    "/auth/reset-password?token=private-fixture&keep=1#form",
  );
  render(
    <CoreAdminContext i18nProvider={createAppI18nProvider("es")}>
      <PasswordResetPage apiUrl="http://localhost:8787" />
    </CoreAdminContext>,
  );

  expect(screen.getByText(/acceder a Savia/i)).toBeVisible();
  expect(screen.queryByText(/activar tu cuenta/i)).not.toBeInTheDocument();
  expect(
    window.location.pathname + window.location.search + window.location.hash,
  ).toBe("/auth/reset-password?keep=1#form");
});

it("shows a password mismatch without treating the reset link as failed", () => {
  window.history.replaceState({}, "", "/auth/reset-password?token=fixture");
  const fetch = vi.spyOn(globalThis, "fetch");
  render(
    <CoreAdminContext i18nProvider={createAppI18nProvider("es")}>
      <PasswordResetPage apiUrl="http://localhost:8787" />
    </CoreAdminContext>,
  );
  fireEvent.change(screen.getByLabelText("Nueva contraseña"), {
    target: { value: "a-secure-password" },
  });
  fireEvent.change(screen.getByLabelText("Confirmar contraseña"), {
    target: { value: "a-different-password" },
  });
  fireEvent.submit(
    screen.getByRole("button", { name: "Guardar contraseña" }).closest("form")!,
  );

  expect(screen.getByRole("alert")).toHaveTextContent("no coinciden");
  expect(screen.getByLabelText("Confirmar contraseña")).toHaveFocus();
  expect(
    screen.queryByRole("link", { name: /solicitar otro enlace/i }),
  ).not.toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalled();
});

it("clears password fields after a successful reset", async () => {
  window.history.replaceState({}, "", "/auth/reset-password?token=fixture");
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(null, { status: 200 }),
  );
  render(
    <CoreAdminContext i18nProvider={createAppI18nProvider("es")}>
      <PasswordResetPage apiUrl="http://localhost:8787" />
    </CoreAdminContext>,
  );
  fireEvent.change(screen.getByLabelText("Nueva contraseña"), {
    target: { value: "a-secure-password" },
  });
  fireEvent.change(screen.getByLabelText("Confirmar contraseña"), {
    target: { value: "a-secure-password" },
  });
  fireEvent.submit(
    screen.getByRole("button", { name: "Guardar contraseña" }).closest("form")!,
  );

  expect(await screen.findByText("Contraseña actualizada")).toHaveFocus();
  expect(screen.queryByLabelText("Nueva contraseña")).not.toBeInTheDocument();
  expect(
    screen.queryByLabelText("Confirmar contraseña"),
  ).not.toBeInTheDocument();
});

it.each([400, 503])(
  "handles a reset response with HTTP %i without confusing link and service errors",
  async (status) => {
    window.history.replaceState({}, "", "/auth/reset-password?token=fixture");
    const send = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status }));
    render(
      <CoreAdminContext i18nProvider={createAppI18nProvider("es")}>
        <PasswordResetPage apiUrl="http://localhost:8787" />
      </CoreAdminContext>,
    );
    for (const label of ["Nueva contraseña", "Confirmar contraseña"]) {
      fireEvent.change(screen.getByLabelText(label), {
        target: { value: "a-secure-password" },
      });
    }
    fireEvent.click(screen.getByRole("button", { name: "Guardar contraseña" }));
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(JSON.parse(String(send.mock.calls[0][1]?.body)).token).toBe(
      "fixture",
    );
    const retry = screen.queryByRole("link", {
      name: /solicitar otro enlace/i,
    });
    if (status === 400) expect(retry).toBeVisible();
    else expect(retry).not.toBeInTheDocument();
  },
);
