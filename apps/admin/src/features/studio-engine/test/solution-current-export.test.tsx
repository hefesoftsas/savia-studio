// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SolutionCurrentExport } from "../solution-current-export";
import { api } from "../api";
import { render } from "./locale-test-render";

vi.mock("../api", () => ({ api: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it("reviews the requested version and downloads only the reviewed snapshot", async () => {
  const manifest = { id: "test.clinic", version: "1.1.0" };
  vi.mocked(api).mockResolvedValue({
    data: {
      manifest,
      changes: [{ object: "appointments", field: "notes", kind: "added" }],
    },
  });
  const download = vi.fn();
  render(
    <SolutionCurrentExport
      id="test.clinic"
      installedVersion="1.0.0"
      disabled={false}
      isCurrent={() => true}
      onDownload={download}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Exportar configuración actual" }),
  );
  expect(
    screen.getByRole("button", { name: "Revisar diferencias" }),
  ).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Nueva versión"), {
    target: { value: "1.1.0" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Revisar diferencias" }));
  expect(await screen.findByText(/appointments.notes/)).toBeInTheDocument();
  expect(api).toHaveBeenCalledWith(
    "/solutions/test.clinic/current-export",
    "POST",
    { version: "1.1.0" },
  );
  expect(download).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Nueva versión"), {
    target: { value: "1.2.0" },
  });
  expect(
    screen.queryByRole("button", { name: "Descargar configuración" }),
  ).toBeNull();
  const nextManifest = { ...manifest, version: "1.2.0" };
  vi.mocked(api).mockResolvedValueOnce({
    data: { manifest: nextManifest, changes: [] },
  });
  fireEvent.click(screen.getByRole("button", { name: "Revisar diferencias" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Descargar configuración" }),
  );
  expect(download).toHaveBeenCalledWith(nextManifest);
});

it("shows export failures and does not offer a download", async () => {
  vi.mocked(api).mockRejectedValue(new Error("Configuración no transportable"));
  render(
    <SolutionCurrentExport
      id="test.clinic"
      installedVersion="1.0.0"
      disabled={false}
      isCurrent={() => true}
      onDownload={vi.fn()}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Exportar configuración actual" }),
  );
  fireEvent.change(screen.getByLabelText("Nueva versión"), {
    target: { value: "2.0.0" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Revisar diferencias" }));
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent("no transportable"),
  );
  expect(
    screen.queryByRole("button", { name: "Descargar configuración" }),
  ).toBeNull();
});
