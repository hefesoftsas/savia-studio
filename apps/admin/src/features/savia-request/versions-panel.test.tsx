import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, it, vi, expect } from "vitest";
import type { RequestFlow } from "./types";
import type { SaviaRequestApi } from "./savia-request-api";
import { VersionsPanel } from "./versions-panel";

afterEach(cleanup);
it("restores only the published definition and preserves scoped variables and identity", async () => {
  const user = userEvent.setup();
  const flow: RequestFlow = {
    id: "flow",
    name: "Current",
    description: "",
    steps: [],
    input: { id: "now" },
    variables: [{ key: "token", value: "", secret: true, configured: true }],
    versions: [],
  };
  const api = {
    readFlow: vi.fn().mockResolvedValue({
      ...flow,
      versions: [{ id: "v1", created_at: "2026-01-01" }],
    }),
    readVersion: vi.fn().mockResolvedValue({
      ...flow,
      id: "other",
      name: "Before",
      input: { id: "old" },
      variables: [],
    }),
  } as unknown as SaviaRequestApi;
  const restore = vi.fn();
  render(
    <VersionsPanel flow={flow} api={api} working={false} onRestore={restore} />,
  );
  await user.selectOptions(await screen.findByRole("combobox"), "v1");
  await user.click(
    await screen.findByRole("button", { name: "Restaurar en borrador" }),
  );
  expect(restore).toHaveBeenCalledWith(
    expect.objectContaining({
      name: "Before",
      input: { id: "old" },
      id: "flow",
      variables: flow.variables,
    }),
  );
  expect(api.readVersion).toHaveBeenCalledWith("flow", "v1");
});
it("compares two releases without showing sensitive values or offering to restore the wrong version", async () => {
  const user = userEvent.setup();
  const flow = {
    id: "f",
    steps: [],
    input: {},
    versions: [
      { id: "v1", created_at: "2026-01-01" },
      { id: "v2", created_at: "2026-02-01" },
    ],
  } as unknown as RequestFlow;
  const api = {
    readFlow: async () => flow,
    readVersion: async (_: string, id: string) => ({
      ...flow,
      steps: [
        {
          id: "lookup",
          name: "Lookup",
          method: "GET",
          headers: { Authorization: "private" },
          url: "https://private.test/" + id,
          body: "",
          pre: "",
          post: "",
        },
      ],
    }),
  } as unknown as SaviaRequestApi;
  render(
    <VersionsPanel flow={flow} api={api} working={false} onRestore={vi.fn()} />,
  );
  await user.selectOptions(await screen.findByRole("combobox"), "v1");
  await user.selectOptions(await screen.findByLabelText("Comparar con"), "v2");
  expect(await screen.findByText("destino")).toBeVisible();
  expect(screen.queryByText(/private/)).toBeNull();
  expect(screen.queryByText("Restaurar en borrador")).toBeNull();
});
