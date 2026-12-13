import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { z } from "zod";
import { withRequestTimeout } from "@/api/request-timeout";
import { retryDeadline } from "@/api/retry-after";
import { retryIsBlocked, useRetryBlocked } from "@/hooks/use-retry-blocked";
import { useMessages } from "@/i18n/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { registrationMessages } from "./registration-messages";
import {
  RegistrationCaptcha,
  type VerificationIssue,
} from "./registration-captcha";
const configuration = z.object({
  tenantId: z.number().int().positive(),
  tenantName: z.string(),
  logoUrl: z.string().nullable().optional(),
  loginUrl: z.string(),
  captchaProvider: z.enum(["turnstile", "altcha"]),
  siteKey: z.string().optional(),
});
const submissionConfirmation = z.object({ accepted: z.literal(true) });
type Configuration = z.infer<typeof configuration>;
type ConfigurationResult =
  | { config: Configuration }
  | { unavailable: "disabled" | "temporary" };
type Submission = {
  name: string;
  email: string;
  password: string;
  passwordConfirmation: string;
  captchaToken: string;
  requestId: string;
};
const RATE_LIMIT_RETRY_MS = 15_000;
/** Anonymous registration never imports the authenticated shell or stores account proofs. */
export function RegistrationPage() {
  const t = useMessages(registrationMessages);
  const [configurationResult, setConfigurationResult] =
    useState<ConfigurationResult>();
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [retryAt, setRetryAt] = useState<number>();
  const retryBlocked = useRetryBlocked(retryAt);
  const loading = !configurationResult;
  const config =
    configurationResult && "config" in configurationResult
      ? configurationResult.config
      : undefined;
  const unavailable =
    configurationResult && "unavailable" in configurationResult
      ? configurationResult.unavailable
      : undefined;
  const [captcha, setCaptcha] = useState(""),
    [verificationIssue, setVerificationIssue] = useState<VerificationIssue>(),
    [error, setError] = useState<keyof typeof registrationMessages>(),
    [pending, setPending] = useState(false),
    [accepted, setAccepted] = useState(false),
    [widgetVersion, setWidgetVersion] = useState(0),
    [uncertain, setUncertain] = useState(false);
  const submitted = useRef<Submission | null>(null);
  const activeSubmission = useRef<AbortController | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    void withRequestTimeout<ConfigurationResult>(
      async (signal) => {
        const response = await fetch("/v1/public/registration", {
          credentials: "omit",
          signal,
        });
        if (response.status === 404) return { unavailable: "disabled" };
        if (!response.ok) return { unavailable: "temporary" };
        return { config: configuration.parse(await response.json()) };
      },
      undefined,
      abort.signal,
    )
      .then((result) => {
        if (!abort.signal.aborted) setConfigurationResult(result);
      })
      .catch(() => {
        if (!abort.signal.aborted)
          setConfigurationResult({ unavailable: "temporary" });
      });
    return () => abort.abort();
  }, [loadAttempt]);
  useEffect(() => () => activeSubmission.current?.abort(), []);
  const handleVerificationToken = useCallback((token: string) => {
    setCaptcha(token);
    if (token) setVerificationIssue(undefined);
  }, []);

  function resetVerification() {
    setCaptcha("");
    setVerificationIssue(undefined);
    setWidgetVersion((version) => version + 1);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (activeSubmission.current || retryIsBlocked(retryAt)) return;
    setError(undefined);
    if (!submitted.current) {
      const data = new FormData(event.currentTarget),
        name = String(data.get("name") ?? "").trim(),
        password = String(data.get("password") ?? ""),
        confirmation = String(data.get("passwordConfirmation") ?? "");
      if (!name) {
        const input = event.currentTarget.elements.namedItem("name");
        if (input instanceof HTMLInputElement) input.focus();
        setError("Enter your name.");
        return;
      }
      if (password !== confirmation) {
        const input = event.currentTarget.elements.namedItem(
          "passwordConfirmation",
        );
        if (input instanceof HTMLInputElement) input.focus();
        setError("Passwords do not match.");
        return;
      }
      if (password.length < 12) {
        setError("Use at least 12 characters.");
        return;
      }
      if (!captcha) {
        setError("Complete verification to continue.");
        return;
      }
      submitted.current = {
        name,
        email: String(data.get("email") ?? "").trim(),
        password,
        passwordConfirmation: confirmation,
        captchaToken: captcha,
        requestId: crypto.randomUUID(),
      };
    }
    const abort = new AbortController();
    const body = JSON.stringify(submitted.current);
    activeSubmission.current = abort;
    setPending(true);
    try {
      const res = await withRequestTimeout(
        async (signal) => {
          const response = await fetch("/v1/public/registration", {
            method: "POST",
            credentials: "omit",
            headers: { "content-type": "application/json" },
            body,
            signal,
          });
          if (response.ok) submissionConfirmation.parse(await response.json());
          return response;
        },
        undefined,
        abort.signal,
      );
      if (abort.signal.aborted) return;
      if (res.ok) {
        submitted.current = null;
        setCaptcha("");
        setAccepted(true);
        setUncertain(false);
        return;
      }
      if (res.status >= 500) {
        setUncertain(true);
        return;
      }
      const rateLimited = res.status === 429;
      if (rateLimited) {
        setRetryAt(retryDeadline(res) ?? Date.now() + RATE_LIMIT_RETRY_MS);
        if (uncertain) return;
      } else {
        setError("Check the fields and complete verification again.");
      }
      submitted.current = null;
      setUncertain(false);
      resetVerification();
    } catch {
      if (abort.signal.aborted) return;
      setUncertain(true);
    } finally {
      activeSubmission.current = null;
      if (!abort.signal.aborted) setPending(false);
    }
  }
  const formError = retryBlocked
    ? "Wait before trying again."
    : (error ??
      (uncertain && !pending
        ? "We could not confirm your request. Retry with the same details."
        : undefined));
  const mismatch = formError === "Passwords do not match.";
  function clearMismatch(event: FormEvent<HTMLInputElement>) {
    const form = event.currentTarget.form;
    if (!mismatch || !form) return;
    const data = new FormData(form);
    if (data.get("password") === data.get("passwordConfirmation"))
      setError(undefined);
  }
  const invalidName = formError === "Enter your name.";
  const loginUrl =
    config?.loginUrl.startsWith("/") && !config.loginUrl.startsWith("//")
      ? config.loginUrl
      : "/api/auth/login";
  return (
    <main className="min-h-dvh bg-background px-5 py-10 text-foreground sm:px-8 sm:py-16">
      <section className="mx-auto max-w-lg" aria-busy={loading || pending}>
        {loading ? (
          <p role="status">{t("Loading…")}</p>
        ) : unavailable ? (
          <>
            <h1 className="text-2xl font-semibold">
              {t("Create your account")}
            </h1>
            <p role="alert" className="mt-4 text-sm">
              {t(
                unavailable === "temporary"
                  ? "Registration could not load. Check your connection and retry."
                  : "Registration is unavailable. Ask your administrator for access.",
              )}
            </p>
            {unavailable === "temporary" && (
              <Button
                type="button"
                variant="outline"
                className="mt-4 min-h-11"
                onClick={() => {
                  setConfigurationResult(undefined);
                  setLoadAttempt((attempt) => attempt + 1);
                }}
              >
                {t("Retry")}
              </Button>
            )}
          </>
        ) : (
          config && (
            <>
              {config.logoUrl &&
                ((config.logoUrl.startsWith("/") &&
                  !config.logoUrl.startsWith("//")) ||
                  config.logoUrl.startsWith("https://")) && (
                  <img
                    src={config.logoUrl}
                    alt={config.tenantName}
                    className="mb-5 h-10 max-w-48 object-contain"
                  />
                )}
              <p className="mb-3 text-sm font-medium text-muted-foreground">
                {config.tenantName}
              </p>
              <h1 className="text-3xl font-semibold tracking-tight">
                {t(accepted ? "Check your email" : "Create your account")}
              </h1>
              <p className="mt-3 text-base leading-relaxed text-muted-foreground">
                {t(
                  accepted
                    ? "If this address can register, you will receive a verification email. Then return to sign in."
                    : "Join your team after verifying your email.",
                )}
              </p>
              {!accepted && (
                <form onSubmit={submit} className="mt-8 space-y-5">
                  <fieldset
                    disabled={pending || uncertain}
                    className="space-y-5 disabled:opacity-70"
                  >
                    <div className="space-y-2">
                      <Label htmlFor="registration-name">{t("Name")}</Label>
                      <Input
                        id="registration-name"
                        name="name"
                        autoComplete="name"
                        required
                        maxLength={100}
                        aria-invalid={invalidName || undefined}
                        aria-describedby={
                          invalidName ? "registration-name-error" : undefined
                        }
                        onChange={(event) => {
                          if (invalidName && event.target.value.trim())
                            setError(undefined);
                        }}
                      />
                      {invalidName && (
                        <p
                          id="registration-name-error"
                          role="alert"
                          className="text-sm text-destructive"
                        >
                          {t(formError)}
                        </p>
                      )}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="registration-email">{t("Email")}</Label>
                      <Input
                        id="registration-email"
                        name="email"
                        type="email"
                        autoComplete="email"
                        required
                        maxLength={254}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="registration-password">
                        {t("Password")}
                      </Label>
                      <Input
                        id="registration-password"
                        name="password"
                        type="password"
                        autoComplete="new-password"
                        required
                        minLength={12}
                        maxLength={128}
                        onChange={clearMismatch}
                        aria-describedby="registration-password-hint"
                      />
                      <p
                        id="registration-password-hint"
                        className="text-sm text-muted-foreground"
                      >
                        {t("Use at least 12 characters.")}
                      </p>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="registration-confirmation">
                        {t("Confirm password")}
                      </Label>
                      <Input
                        id="registration-confirmation"
                        name="passwordConfirmation"
                        aria-invalid={mismatch || undefined}
                        aria-describedby={
                          mismatch
                            ? "registration-confirmation-error"
                            : undefined
                        }
                        onChange={clearMismatch}
                        type="password"
                        autoComplete="new-password"
                        required
                        minLength={12}
                        maxLength={128}
                      />
                      {mismatch && (
                        <p
                          role="alert"
                          id="registration-confirmation-error"
                          className="text-sm text-destructive"
                        >
                          {t("Passwords do not match.")}
                        </p>
                      )}
                    </div>
                  </fieldset>
                  {!uncertain && (
                    <RegistrationCaptcha
                      key={widgetVersion}
                      provider={config.captchaProvider}
                      tenantId={config.tenantId}
                      siteKey={config.siteKey}
                      onToken={handleVerificationToken}
                      onError={setVerificationIssue}
                    />
                  )}
                  {!uncertain && verificationIssue && (
                    <div className="space-y-2">
                      <p role="alert" className="text-sm text-destructive">
                        {t(
                          verificationIssue === "expired"
                            ? "Verification expired. Retry to continue."
                            : "Verification could not finish. Check your connection and retry.",
                        )}
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        className="min-h-11"
                        disabled={pending}
                        onClick={resetVerification}
                      >
                        {t("Retry verification")}
                      </Button>
                    </div>
                  )}
                  {formError && !invalidName && !mismatch && (
                    <p role="alert" className="text-sm text-destructive">
                      {t(formError)}
                    </p>
                  )}
                  <Button
                    type="submit"
                    className="w-full max-sm:min-h-11"
                    disabled={
                      pending || retryBlocked || (!captcha && !uncertain)
                    }
                  >
                    {t(pending ? "Creating account…" : "Create account")}
                  </Button>
                  <p className="text-sm text-muted-foreground">
                    {t("Initial access: Viewer")}
                  </p>
                </form>
              )}
            </>
          )
        )}
        {!loading && (
          <a
            href={loginUrl}
            className="mt-8 inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-4"
          >
            {t("Back to sign in")}
          </a>
        )}
      </section>
    </main>
  );
}
