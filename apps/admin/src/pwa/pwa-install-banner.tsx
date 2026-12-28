import { lazy, Suspense, useCallback, useState } from "react";
import { Download, X } from "lucide-react";
import { useTranslate } from "ra-core";
import { Button } from "@/components/ui/button";
import { usePwaInstall } from "./use-pwa-install";
import { usePwaInstallAction } from "./use-pwa-install-action";
import { cn } from "@/lib/utils";

const PwaInstallDialog = lazy(async () => ({
  default: (await import("./pwa-install-dialog")).PwaInstallDialog,
}));

export const PWA_BANNER_DISMISS_KEY = "savia.pwa.install-banner-dismissed";
export const PWA_BANNER_DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function isBannerDismissed(): boolean {
  try {
    const raw = localStorage.getItem(PWA_BANNER_DISMISS_KEY);
    if (!raw) return false;
    return Date.now() - Number(raw) < PWA_BANNER_DISMISS_TTL_MS;
  } catch {
    return false;
  }
}

/**
 * Automatic install prompt in the workspace footer. The user-menu item
 * remains available while the footer is reserved for cookie consent.
 */
export function PwaInstallBanner({
  className,
  deferred = false,
}: {
  className?: string;
  deferred?: boolean;
}) {
  const translate = useTranslate();
  const { isInstalled, isInstallable } = usePwaInstall();
  const { platform, dialogOpen, setDialogOpen, handleInstall } =
    usePwaInstallAction();
  const [dismissed, setDismissed] = useState(isBannerDismissed);

  const handleDismiss = useCallback(() => {
    try {
      localStorage.setItem(PWA_BANNER_DISMISS_KEY, String(Date.now()));
    } catch {
      // storage unavailable: dismiss for this session only
    }
    setDismissed(true);
  }, []);

  if (deferred || isInstalled || !isInstallable || dismissed) {
    return null;
  }

  const title = translate("savia.pwa.bannerTitle", {
    _: "Instala Savia en tu dispositivo",
  });
  const subtitle = translate("savia.pwa.bannerSubtitle", {
    _: "Acceso rápido desde tu pantalla de inicio y pantalla completa.",
  });
  const installLabel = translate("savia.pwa.installAppShort", {
    _: "Instalar app",
  });
  const dismissLabel = translate("savia.pwa.bannerDismiss", {
    _: "Ahora no",
  });

  return (
    <>
      <div
        role="region"
        aria-label={title}
        data-slot="workspace-notice"
        className={cn(
          "max-h-[45svh] shrink-0 overflow-y-auto border-t bg-popover px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:px-4 print:hidden",
          className,
        )}
      >
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 sm:flex-wrap sm:gap-x-6">
          <div className="flex min-w-0 flex-1 items-center sm:basis-64 gap-3">
            <div className="hidden size-10 shrink-0 items-center sm:flex justify-center rounded-xl bg-primary/10 text-primary">
              <Download className="size-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground max-sm:text-balance max-sm:leading-tight">
                {title}
              </p>
              <p className="hidden text-xs text-muted-foreground sm:block">
                {subtitle}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              size="sm"
              className="max-sm:h-auto max-sm:min-h-11 max-sm:whitespace-normal"
              onClick={handleInstall}
            >
              {installLabel}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-11 sm:size-8"
              onClick={handleDismiss}
              aria-label={dismissLabel}
              title={dismissLabel}
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </div>

      {dialogOpen && (
        <Suspense fallback={null}>
          <PwaInstallDialog
            open={dialogOpen}
            onOpenChange={setDialogOpen}
            platform={platform}
          />
        </Suspense>
      )}
    </>
  );
}
