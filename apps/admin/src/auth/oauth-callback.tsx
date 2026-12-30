import { useEffect, useState, type CSSProperties } from "react";
import { useTranslate } from "ra-core";
import {
  brandingForeground,
  type TenantBranding,
} from "@savia/tenant-host/branding";
import { SAVIA_LOADING_LOGO } from "@savia/tenant-host/loading";
import {
  oauthLayoutCss,
  oauthPaletteCss,
  oauthResponsiveCss,
} from "@savia/tenant-host/oauth-layout";
import { useLoadingTimeout } from "@/components/admin/loading-recovery";
import { useTenantBranding } from "@/features/tenant-branding/tenant-branding-provider";
import { useMessages } from "@/i18n/core";
import { loadingMessages, oauthCallbackMessages } from "@/i18n/locales/loading";
import { isOfflineError } from "@/offline/offline-error";
import { PwaSplash } from "@/pwa/pwa-splash";
import {
  OAuthCallbackError,
  type AuthSession,
  type CallbackResult,
} from "./auth-session";

const callbackCss = `
.oauth-screen {
  ${oauthPaletteCss}
  background: var(--background);
  color: var(--foreground);
  font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}
${oauthLayoutCss}
.oauth-heading h1 { font-weight: 700; }
.oauth-screen[data-tenant-branding] .savia-brand-logo { max-width: min(100%, 18rem); height: 3rem; }
.oauth-screen[data-tenant-branding] .oauth-kicker { color: var(--foreground) !important; }
.oauth-aside { display: grid; place-items: center; background: var(--aside) center / cover; }
.oauth-aside::before { content: ""; width: min(46%, 17rem); aspect-ratio: 1; background: var(--aside-mark, white); mask: url("${SAVIA_LOADING_LOGO}") center / contain no-repeat; }
.oauth-aside.has-cover::before { display: none; }
${oauthResponsiveCss}
`;

function failureReason(error: unknown): keyof typeof oauthCallbackMessages {
  if (error instanceof OAuthCallbackError) {
    if (error.code === "INVALID_OAUTH_STATE") return "invalid";
    if (
      error.code === "AUTHENTICATION_UNAVAILABLE" ||
      error.status === 429 ||
      (error.status ?? 0) >= 500
    )
      return "unavailable";
  } else if (isOfflineError(error)) return "connection";
  return "incomplete";
}

export function OAuthCallback({
  session,
  onComplete,
}: {
  session: Pick<AuthSession, "handleCallback" | "getAuthorizeUrl">;
  onComplete(result: CallbackResult): void;
}) {
  const translate = useTranslate();
  const t = useMessages(oauthCallbackMessages);
  const loading = useMessages(loadingMessages);
  const { branding: hostBranding } = useTenantBranding();
  const [failure, setFailure] = useState<{
    reason: keyof typeof oauthCallbackMessages;
    retryHref?: string;
    branding?: TenantBranding;
  }>();
  const timedOut = useLoadingTimeout(undefined, !failure);

  useEffect(() => {
    let active = true;
    void session.handleCallback().then(
      (result) => {
        if (active) onComplete(result ?? {});
      },
      (error: unknown) => {
        if (!active) return;
        const callback =
          error instanceof OAuthCallbackError ? error : undefined;
        setFailure({
          reason: failureReason(error),
          retryHref: callback?.retryHref,
          branding: callback?.branding,
        });
      },
    );
    return () => {
      active = false;
    };
  }, [session, onComplete]);

  // Reloading the callback could replay a code already consumed by the API.
  if (!failure && !timedOut) return <PwaSplash recoverOnTimeout={false} />;

  const branding = failure?.branding ?? hostBranding;
  const colors = branding && {
    "--primary": branding.primaryColor,
    "--primary-foreground": brandingForeground(branding.primaryColor),
    "--aside": branding.accentColor,
    "--aside-mark": brandingForeground(branding.accentColor),
  };
  return (
    <div
      className="oauth-screen"
      data-tenant-branding={branding ? "true" : undefined}
      style={(colors ?? undefined) as CSSProperties | undefined}
    >
      <style>{callbackCss}</style>
      <main className="oauth-workspace" aria-labelledby="sign-in-heading">
        <div className="savia-brand">
          <img
            className="savia-brand-logo"
            src={branding?.logoUrl ?? "/savia-logo-large-480.webp"}
            alt={branding?.logoUrl ? branding.displayName : "Savia"}
            referrerPolicy="no-referrer"
            width={480}
            height={139}
          />
        </div>
        <div className="oauth-form-column">
          <div className="oauth-heading" role="alert">
            <p className="oauth-kicker">
              {branding?.displayName ?? loading("signInTitle")}
            </p>
            <h1 id="sign-in-heading">
              {failure
                ? translate("savia.auth.signInFailed")
                : loading("loadingLong")}
            </h1>
            {failure && <p>{t(failure.reason)}</p>}
          </div>
          <a
            className="oauth-action-link oauth-submit"
            href={failure?.retryHref ?? session.getAuthorizeUrl()}
            referrerPolicy="no-referrer"
          >
            {loading("signInAgain")}
          </a>
        </div>
      </main>
      <aside
        className={branding?.coverUrl ? "oauth-aside has-cover" : "oauth-aside"}
        aria-hidden="true"
        style={
          branding?.coverUrl
            ? { backgroundImage: `url("${branding.coverUrl}")` }
            : undefined
        }
      />
    </div>
  );
}
