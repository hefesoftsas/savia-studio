// @vitest-environment jsdom
import React from "react";
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { render } from "./studio-test-render";

const { wizardModuleLoaded } = vi.hoisted(() => ({
  wizardModuleLoaded: vi.fn(),
}));

vi.mock("../collection-import-wizard", () => {
  wizardModuleLoaded();
  return {
    CollectionImportWizard: () => <div role="dialog">Spreadsheet wizard</div>,
  };
});

import Root from "../app";
import { setStudioRuntime } from "../runtime";

afterEach(() => {
  cleanup();
  setStudioRuntime({ embedded: false });
  window.history.replaceState(null, "", "/");
});

it("keeps the spreadsheet wizard out of normal Studio and opens it on demand", async () => {
  const user = userEvent.setup();
  setStudioRuntime({
    embedded: true,
    businessSetupEnabled: false,
    transport: async () => Response.json({ data: [] }),
  });

  render(<Root embedded search="tenantId=6&view=new-object" />);

  expect(wizardModuleLoaded).not.toHaveBeenCalled();
  await user.click(
    await screen.findByRole("button", { name: "Crear desde archivo" }),
  );
  expect(await screen.findByText("Spreadsheet wizard")).toBeVisible();
  expect(wizardModuleLoaded).toHaveBeenCalledTimes(1);
});

it("opens the spreadsheet wizard for a direct import-spreadsheet route", async () => {
  setStudioRuntime({
    embedded: true,
    businessSetupEnabled: false,
    transport: async () => Response.json({ data: [] }),
  });

  render(<Root embedded search="tenantId=6&view=import-spreadsheet" />);

  expect(await screen.findByText("Spreadsheet wizard")).toBeVisible();
});
