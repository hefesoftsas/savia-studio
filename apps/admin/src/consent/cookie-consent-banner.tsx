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
    _: "Las esenciales permiten usar Savia. Las de análisis y marketing son opcionales.",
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
        <div className="mx-auto grid max-w-6xl grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-6 sm:gap-y-3">
          <div className="contents sm:flex sm:min-w-0 sm:flex-1 sm:basis-72 sm:items-start sm:gap-3">
            <div className="hidden sm:flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Cookie className="size-5" aria-hidden="true" />
            </div>
            <div className="contents sm:block sm:min-w-0 sm:flex-1">
              <p className="self-center text-sm font-semibold text-foreground">
                {title}
              </p>
              <p className="col-span-2 row-start-2 max-w-[68ch] text-sm leading-normal sm:mt-1 text-muted-foreground">
                {message}
              </p>
            </div>
          </div>
          <div className="contents sm:flex sm:max-w-full sm:flex-wrap sm:items-center sm:gap-2">
            <Button
              type="button"
              variant="ghost"
              className="col-start-2 row-start-1 max-sm:h-auto max-sm:min-h-10 max-sm:justify-self-end max-sm:whitespace-normal max-sm:has-[>svg]:px-1 max-sm:text-primary"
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
              <span className="col-span-2" role="status">
                {translate("ra.message.loading", { _: "Cargando…" })}
              </span>
            )}
            {loadState === "failed" && (
              <span className="col-span-2" role="alert">
                {translate("ra.notification.http_error", {
                  _: "Error de conexión",
                })}
              </span>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="max-sm:h-auto max-sm:min-h-11 max-sm:whitespace-normal max-sm:px-2"
              onClick={() => record({ analytics: false, marketing: false })}
            >
              <ShieldCheck
                className="hidden size-4 sm:block"
                aria-hidden="true"
              />
              {rejectLabel}
            </Button>
            <Button
              type="button"
              size="sm"
              className="max-sm:h-auto max-sm:min-h-11 max-sm:whitespace-normal max-sm:px-2"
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
