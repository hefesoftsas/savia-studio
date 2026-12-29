import { useEffect, useState } from "react";
import { Eye, LogOut } from "lucide-react";
import { useGetIdentity } from "ra-core";
import {
  broadcastImpersonationChange,
  IMPERSONATION_CHANNEL_NAME,
  IMPERSONATION_STORAGE_KEY,
  isLocalImpersonationStamp,
  type SaviaUserIdentity,
} from "@/auth/auth-session";
import { reloadAfterPrincipalChange } from "@/auth/session-generation";
import { IdentityClient } from "@/api/identity-client";
import { useOptionalAppServices } from "@/features/assistant/assistant-context";
import { useMessages } from "@/i18n/core";
import { shellUiMessages } from "@/i18n/locales/shell-ui";
import { Button } from "@/components/ui/button";

export function ImpersonationBanner() {
  const { data } = useGetIdentity();
  const identity = data as SaviaUserIdentity | undefined;
  const impersonation = identity?.impersonation;
  const services = useOptionalAppServices();
  const t = useMessages(shellUiMessages);
  const [exiting, setExiting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let refreshing = false;
    const recheckSession = () => {
      if (refreshing) return;
      refreshing = true;
      reloadAfterPrincipalChange();
    };
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === IMPERSONATION_STORAGE_KEY &&
        event.newValue &&
        !isLocalImpersonationStamp(event.newValue)
      ) {
        recheckSession();
      }
    };
    // A history restore can revive the page from before impersonation.
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) recheckSession();
    };
    // Recheck even on an idle tab. Avoid repeated reloads if the local
    // clock is ahead of the server or the expiry value is malformed.
    const remaining = Date.parse(impersonation?.expiresAt ?? "") - Date.now();
    const expiry =
      remaining > 0 ? window.setTimeout(recheckSession, remaining) : undefined;
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("storage", onStorage);
    let channel: BroadcastChannel | undefined;
    try {
      if (typeof BroadcastChannel !== "undefined") {
        channel = new BroadcastChannel(IMPERSONATION_CHANNEL_NAME);
        channel.onmessage = (event: MessageEvent<{ stamp?: unknown }>) => {
          if (isLocalImpersonationStamp(event.data?.stamp)) return;
          recheckSession();
        };
      }
    } catch {
      channel = undefined;
    }
    return () => {
      if (expiry !== undefined) window.clearTimeout(expiry);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("storage", onStorage);
      channel?.close();
    };
  }, [impersonation?.expiresAt]);

  if (!impersonation || !identity) return null;

  const targetLabel = identity.email
    ? `${identity.fullName} (${identity.email})`
    : identity.fullName;

  const handleExit = async () => {
    if (!services?.apiClient || exiting) return;
    setExiting(true);
    setError(null);
    try {
      await new IdentityClient(services.apiClient).stopImpersonation();
      broadcastImpersonationChange();
      reloadAfterPrincipalChange("#/users");
    } catch {
      setError(t("Could not exit impersonation."));
      setExiting(false);
    }
  };

  return (
    <section
      role="region"
      aria-label={t("Impersonation active")}
      className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-amber-950 dark:border-amber-800/80 dark:bg-amber-950/70 dark:text-amber-50"
    >
      <div className="flex min-w-0 items-center gap-2 text-sm">
        <Eye aria-hidden="true" className="size-4 shrink-0" />
        <p className="min-w-0 truncate">
          <span className="font-semibold">{t("Viewing as")}</span>{" "}
          <span>{targetLabel}</span>
          <span className="mx-1.5 opacity-60">·</span>
          <span className="opacity-80">
            {t("Started by")} {impersonation.actor.displayName}
          </span>
        </p>
      </div>
      <div className="flex items-center gap-2">
        {error ? (
          <span role="alert" className="text-xs font-medium text-destructive">
            {error}
          </span>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={exiting}
          onClick={() => void handleExit()}
          className="h-8 shrink-0 border-amber-400 bg-background text-foreground hover:bg-amber-100 dark:border-amber-700 dark:hover:bg-amber-900"
        >
          <LogOut aria-hidden="true" className="size-3.5" />
          {t("Exit view")}
        </Button>
      </div>
    </section>
  );
}
