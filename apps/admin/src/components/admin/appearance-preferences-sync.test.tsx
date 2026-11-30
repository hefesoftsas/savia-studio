import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { defaultTenantBranding } from "@savia/tenant-host/branding";
import { afterEach, expect, it, vi } from "vitest";
import type { AppServices } from "@/app-services";
import { AppServicesProvider } from "@/features/assistant/assistant-context";
import {
  TenantBrandingProvider,
  useTenantBranding,
} from "@/features/tenant-branding/tenant-branding-provider";
import { ThemeProvider } from "./theme-provider";
import { useTheme } from "./use-theme";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const personalAppearance = {
  version: 1,
  theme: "light",
  colorTheme: "emerald",
} as const;

function AppearanceControls() {
  const { setTheme, setColorTheme } = useTheme();
  const { refetch } = useTenantBranding();
  return (
    <>
      <button onClick={() => setTheme("light")}>Light</button>
      <button onClick={() => setColorTheme("teal")}>Teal</button>
      <button onClick={() => void refetch()}>Reload branding</button>
    </>
  );
}

function tree(services: AppServices) {
  return (
    <AppServicesProvider services={services}>
      <TenantBrandingProvider>
        <ThemeProvider>
          <AppearanceControls />
        </ThemeProvider>
      </TenantBrandingProvider>
    </AppServicesProvider>
  );
}

function stubBranding() {
  const branding = {
    ...defaultTenantBranding("Workspace"),
    defaultThemeMode: "dark",
    defaultColorTheme: "violet",
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ data: branding })),
  );
  return branding;
}

function stubPreferences(saved: unknown = null) {
  const preferences = {
    getAppearance: vi.fn().mockResolvedValue(saved),
    saveAppearance: vi.fn().mockResolvedValue(undefined),
  };
  const services = { userPreferences: preferences } as unknown as AppServices;
  return { preferences, services };
}

it("inherits tenant mode and palette without saving them as personal preferences", async () => {
  const branding = stubBranding();
  const { preferences, services } = stubPreferences();
  render(tree(services));

  const root = document.documentElement;
  await waitFor(() => expect(root).toHaveClass("dark"));
  expect(root).toHaveAttribute("data-color-theme", "violet");

  await act(async () => {
    branding.defaultColorTheme = "blue";
    fireEvent.click(screen.getByRole("button", { name: "Reload branding" }));
    window.dispatchEvent(new Event("savia:account-changed"));
  });
  expect(root).toHaveAttribute("data-color-theme", "blue");
  expect(preferences.saveAppearance).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Light" }));
  await waitFor(() =>
    expect(preferences.saveAppearance).toHaveBeenCalledWith({
      version: 1,
      theme: "light",
      colorTheme: "blue",
    }),
  );
  expect(root).toHaveClass("light");
});

it("preserves saved preferences even when they match the platform defaults", async () => {
  const branding = stubBranding();
  const { preferences, services } = stubPreferences(personalAppearance);
  const view = render(tree(services));
  const root = document.documentElement;
  await act(async () => {});
  expect(root).toHaveClass("light");
  expect(root).toHaveAttribute("data-color-theme", "emerald");

  view.rerender(tree({ ...services }));
  expect(preferences.getAppearance).toHaveBeenCalledTimes(1);

  await act(async () => {
    branding.defaultColorTheme = "blue";
    fireEvent.click(screen.getByRole("button", { name: "Reload branding" }));
    window.dispatchEvent(new Event("savia:account-changed"));
  });
  expect(preferences.getAppearance).toHaveBeenCalledTimes(2);
  expect(root).toHaveClass("light");
  expect(root).toHaveAttribute("data-color-theme", "emerald");
  expect(preferences.saveAppearance).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Teal" }));
  await waitFor(() =>
    expect(preferences.saveAppearance).toHaveBeenCalledWith({
      ...personalAppearance,
      colorTheme: "teal",
    }),
  );
  expect(root).toHaveAttribute("data-color-theme", "teal");
});

it("keeps the saved palette when the user changes mode during hydration", async () => {
  stubBranding();
  const { preferences, services } = stubPreferences();
  let finishRead!: (settings: unknown) => void;
  preferences.getAppearance.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishRead = resolve;
      }),
  );
  render(tree(services));

  await waitFor(() => expect(preferences.getAppearance).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "Light" }));
  await act(async () => {
    finishRead({ version: 1, theme: "dark", colorTheme: "amber" });
  });

  expect(preferences.saveAppearance).toHaveBeenCalledWith({
    version: 1,
    theme: "light",
    colorTheme: "amber",
  });
  expect(document.documentElement).toHaveAttribute("data-color-theme", "amber");
});

it("keeps a failed palette selection when the next mode change is saved", async () => {
  stubBranding();
  const { preferences, services } = stubPreferences({
    ...personalAppearance,
    theme: "dark",
  });
  preferences.saveAppearance.mockRejectedValueOnce(new Error("Unavailable"));
  render(tree(services));
  await act(async () => {});

  fireEvent.click(screen.getByRole("button", { name: "Teal" }));
  await waitFor(() =>
    expect(preferences.saveAppearance).toHaveBeenCalledOnce(),
  );
  await act(async () => {
    window.dispatchEvent(new Event("savia:account-changed"));
  });
  expect(document.documentElement).toHaveAttribute("data-color-theme", "teal");

  fireEvent.click(screen.getByRole("button", { name: "Light" }));
  await waitFor(() =>
    expect(preferences.saveAppearance).toHaveBeenLastCalledWith({
      version: 1,
      theme: "light",
      colorTheme: "teal",
    }),
  );
});
