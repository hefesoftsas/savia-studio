import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { I18nContextProvider } from "ra-core";
import { i18nProvider } from "@/lib/i18nProvider";
import { PwaInstallDialog } from "./pwa-install-dialog";

describe("PwaInstallDialog recovery", () => {
  afterEach(() => {
    cleanup();
  });

  it("keeps the dialog usable when instructions fail and retries on demand", async () => {
    const load = vi.fn(() => {
      throw new Error("offline");
    });
    vi.doMock("./pwa-install-steps", load);
    try {
      const view = (open: boolean) => (
        <I18nContextProvider value={i18nProvider}>
          <PwaInstallDialog
            open={open}
            onOpenChange={vi.fn()}
            platform="android"
          />
        </I18nContextProvider>
      );
      const { rerender } = render(view(false));
      expect(load).not.toHaveBeenCalled();
      rerender(view(true));
      expect(screen.getByRole("dialog")).toBeVisible();
      expect(screen.getByRole("status")).toBeVisible();
      const retry = await screen.findByRole("button", { name: "Reintentar" });
      expect(screen.getByRole("button", { name: "Entendido" })).toBeEnabled();
      vi.doUnmock("./pwa-install-steps");
      fireEvent.click(retry);
      expect(await screen.findByText(/Abre el menú de Chrome/i)).toBeVisible();
    } finally {
      vi.doUnmock("./pwa-install-steps");
    }
  });
});
