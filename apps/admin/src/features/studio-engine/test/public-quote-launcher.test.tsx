import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "./studio-test-render";
import { setStudioRuntime } from "../runtime";
import {
  PublicQuoteLauncher,
  publicQuoteTarget,
} from "../public-quote-launcher";

const permissions = vi.hoisted(() => vi.fn());
vi.mock("@/features/assistant/assistant-context", () => {
  const session = { getPermissions: permissions };
  return { useOptionalAppServices: () => ({ authSession: session }) };
});
vi.mock("@savia/release-catalog/sidebar-presets", () => ({
  publicQuoteNavigation: [
    {
      pluginId: "sample.quotes",
      screenPaths: ["wizard", "settings"],
      objects: ["guided", "requests"],
    },
  ],
}));
afterEach(() => {
  cleanup();
  permissions.mockReset();
  setStudioRuntime({ embedded: false });
});
const objects = [
  { name: "requests", label: "Quote requests" },
  { name: "guided", label: "Guided quotes" },
];
const entry = { pluginId: "sample.quotes", path: "wizard" };
const request = vi.fn(async () => Response.json({ data: [] }));

it("uses the solution wizard when available and the installed collection for standalone plugins", () => {
  expect(publicQuoteTarget(entry, objects)?.name).toBe("guided");
  expect(
    publicQuoteTarget({ ...entry, path: "settings" }, objects.slice(0, 1))
      ?.name,
  ).toBe("requests");
  expect(
    publicQuoteTarget({ pluginId: entry.pluginId, object: "guided" }, objects)
      ?.name,
  ).toBe("guided");
  expect(
    publicQuoteTarget({ ...entry, pluginId: "other" }, objects),
  ).toBeUndefined();
  expect(
    publicQuoteTarget({ ...entry, path: "unrelated" }, objects),
  ).toBeUndefined();
  expect(publicQuoteTarget(entry, [])).toBeUndefined();
});

it("allows an administrator to manage the current tenant without leaving their quote", async () => {
  permissions.mockResolvedValue({
    canManageIdentity: false,
    memberships: [{ agencyId: 12, role: "agency_admin" }],
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 12,
    publicFormTransport: request,
  });
  render(<PublicQuoteLauncher entry={entry} objects={objects} />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Cotizadores públicos" }),
  );
  expect(
    await screen.findByRole("dialog", { name: "Cotizadores públicos" }),
  ).toBeTruthy();
  // The dialog shell mounts before the lazy manager and its transport.
  expect(
    await screen.findByText("Publicar cotizador", {}, { timeout: 10_000 }),
  ).toBeTruthy();
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      "/v1/public-forms?tenantId=12&objectName=guided",
      expect.anything(),
    ),
  );
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("does not offer publication to an operator or an administrator of another tenant", async () => {
  request.mockClear();
  permissions.mockResolvedValue({
    canManageIdentity: false,
    memberships: [
      { tenantId: 12, role: "operator" },
      { tenantId: 13, role: "tenant_admin" },
    ],
  });
  setStudioRuntime({
    embedded: true,
    tenantId: 12,
    publicFormTransport: request,
  });
  render(<PublicQuoteLauncher entry={entry} objects={objects} />);
  await waitFor(() => expect(permissions).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("button")).toBeNull();
  expect(request).not.toHaveBeenCalled();
});
