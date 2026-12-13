import { useCallback, useState } from "react";
import { Cookie, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { useTranslate } from "ra-core";
import { Button } from "@/components/ui/button";
import { canPreloadRoutes } from "@/route-preload";
import { preloadablePage } from "@/preloadable-page";
import {
  getCookieConsent,
  setCookieConsent,
  type CookieConsentPreferences,
  type OptionalCookieCategory,
} from "./cookie-consent-storage";

const Preferences = preloadablePage(
  () => import("./cookie-preferences-dialog"),
);
function preparePreferences() {
  if (canPreloadRoutes()) void Preferences.preload().catch(() => undefined);
}

/**
 * Reserve space in the page until the user makes an explicit consent choice.
 */
export function CookieConsentBanner({
  onDecision,
}: { onDecision?: () => void } = {}) {
  const translate = useTranslate();
  const [decision, setDecision] = useState<CookieConsentPreferences | null>(
    getCookieConsent,
  );
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadState, setLoadState] = useState<"idle" | "loading" | "failed">(
    "idle",
  );
  async function openPreferences() {
    if (!loaded) {
      setLoadState("loading");
      try {
        await Preferences.preload();
        setLoaded(true);
        setLoadState("idle");
      } catch {
        setLoadState("failed");
        return;
      }
    }
    setPreferencesOpen(true);
  }
  const [optional, setOptional] = useState<
    Record<OptionalCookieCategory, boolean>
  >(decision?.optional ?? { analytics: false, marketing: false });

  const record = useCallback(
    (choices: Record<OptionalCookieCategory, boolean>) => {
      setDecision(setCookieConsent(choices));
      setPreferencesOpen(false);
      onDecision?.();
    },
    [onDecision],
  );

  if (decision) {
    return null;
  }

  const title = translate("savia.consent.title", {
    _: "Usamos cookies",
  });
  const message = translate("savia.consent.message", {
    _: "Usamos cookies esenciales para que la plataforma funcione y, si lo autorizas, cookies analíticas y de marketing para mejorar tu experiencia.",
  });
  const acceptLabel = translate("savia.consent.acceptAll", {
    _: "Aceptar todas",
  });
  const rejectLabel = translate("savia.consent.rejectNonEssential", {
    _: "Solo esenciales",
  });
  const preferencesLabel = translate("savia.consent.preferences", {
    _: "Preferencias",
  });

  return (
    <>
      <div
        role="region"
        aria-label={title}
        data-slot="workspace-notice"
        className="max-h-[45svh] shrink-0 overflow-y-auto border-t bg-popover px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4 print:hidden"
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 flex-1 basis-72 items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Cookie className="size-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-foreground">{title}</p>
              <p className="mt-1 max-w-[68ch] text-sm leading-normal text-muted-foreground">
                {message}
              </p>
            </div>
          </div>
          <div className="flex max-w-full flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onPointerEnter={preparePreferences}
              onFocus={preparePreferences}
              aria-haspopup="dialog"
              aria-busy={loadState === "loading"}
              onClick={openPreferences}
            >
              <SlidersHorizontal className="size-4" aria-hidden="true" />
              {preferencesLabel}
            </Button>
            {loadState === "loading" && (
              <span role="status">
                {translate("ra.message.loading", { _: "Cargando…" })}
              </span>
            )}
            {loadState === "failed" && (
              <span role="alert">
                {translate("ra.notification.http_error", {
                  _: "Error de conexión",
                })}
              </span>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => record({ analytics: false, marketing: false })}
            >
              <ShieldCheck className="size-4" aria-hidden="true" />
              {rejectLabel}
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => record({ analytics: true, marketing: true })}
            >
              {acceptLabel}
            </Button>
          </div>
        </div>
      </div>

      {loaded && (
        <Preferences
          preferencesOpen={preferencesOpen}
          setPreferencesOpen={setPreferencesOpen}
          preferencesLabel={preferencesLabel}
          optional={optional}
          setOptional={setOptional}
          record={record}
        />
      )}
    </>
  );
}
