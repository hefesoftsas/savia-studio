import "@/i18n/locales/password-reset";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useTranslate } from "ra-core";
import { Building2, CheckCircle2, KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMessages } from "@/i18n/core";

const messages = {
  "Request another link": [
    "Solicitar otro enlace",
    "Request another link",
    "Solicitar outro link",
  ],
  "Password length": [
    "Usa al menos 12 caracteres.",
    "Use at least 12 characters.",
    "Use pelo menos 12 caracteres.",
  ],
} as const;

function requestUrl(baseUrl: string, path: string): string {
  return new URL(path, `${baseUrl.replace(/\/$/, "")}/`).toString();
}

export function PasswordResetPage({ apiUrl }: { apiUrl: string }) {
  const translate = useTranslate();
  const t = useMessages(messages);
  const heading = useRef<HTMLHeadingElement>(null);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<
    "minLength" | "mismatch" | "link" | "generic" | null
  >(null);
  const [complete, setComplete] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [token] = useState(() =>
    new URLSearchParams(window.location.search).get("token"),
  );
  const [invalidLink] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return !params.get("token") || params.has("error");
  });
  const recoveryUrl = requestUrl(apiUrl, "/api/auth/forgot-password");

  useEffect(() => {
    if (!token) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("token");
    window.history.replaceState(window.history.state, "", url);
  }, [token]);

  useLayoutEffect(() => {
    if (complete) heading.current?.focus();
  }, [complete]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token) {
      setError("link");
      return;
    }
    if (password.length < 12) {
      setError("minLength");
      return;
    }
    if (password !== confirmation) {
      setError("mismatch");
      event.currentTarget
        .querySelector<HTMLInputElement>("#confirm-password")
        ?.focus();
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch(
        requestUrl(apiUrl, "/api/auth/reset-password"),
        {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ token, newPassword: password }),
        },
      );
      if (!response.ok) {
        setError(response.status === 400 ? "link" : "generic");
        return;
      }
      setPassword("");
      setConfirmation("");
      setComplete(true);
    } catch {
      setError("generic");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-svh items-center justify-center bg-[#f7f9fb] px-4 py-8 text-[#102a43] [--primary:#087f8c] [--primary-foreground:#fff] [--ring:#167d9a] dark:bg-background dark:text-foreground">
      <section
        className="w-full max-w-md rounded-xl border bg-card p-5 shadow-sm sm:p-8"
        aria-live="polite"
      >
        <div className="flex items-center justify-between">
          <img
            src="/savia-logo-large-480.webp"
            alt="Savia"
            referrerPolicy="no-referrer"
            className="h-7 w-auto dark:rounded dark:bg-white dark:px-2"
          />
          <div className="flex size-10 items-center justify-center rounded-full bg-[#e5f6f3] text-[#076973]">
            {complete ? (
              <CheckCircle2 className="size-5" />
            ) : (
              <KeyRound className="size-5" />
            )}
          </div>
        </div>
        <h1
          ref={heading}
          tabIndex={-1}
          className="mt-6 text-2xl font-semibold tracking-tight"
        >
          {complete
            ? translate("savia.passwordReset.successTitle", {
                _: "Contraseña actualizada",
              })
            : invalidLink
              ? translate("savia.passwordReset.title", {
                  _: "Restablecer contraseña",
                })
              : translate("savia.passwordReset.createPasswordTitle", {
                  _: "Elige una contraseña nueva",
                })}
        </h1>
        {!invalidLink && (
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            {complete
              ? translate("savia.passwordReset.successDescription", {
                  _: "Ya puedes ingresar a Savia con tu nueva contraseña.",
                })
              : translate("savia.passwordReset.description", {
                  _: "Usa una contraseña nueva para terminar de configurar tu cuenta o recuperar el acceso.",
                })}
          </p>
        )}
        {complete ? (
          <Button
            className="mt-6 min-h-11 w-full"
            onClick={() => window.location.replace(window.location.origin)}
          >
            <Building2 className="size-4" />
            {translate("savia.passwordReset.goToSavia", { _: "Ir a Savia" })}
          </Button>
        ) : invalidLink ? (
          <div className="mt-6 grid gap-4">
            <p role="alert" className="text-sm text-destructive">
              {translate("savia.passwordReset.errors.failed", {
                _: "Este enlace no es válido o ya venció. Solicita otro para continuar.",
              })}
            </p>
            <Button asChild className="min-h-11">
              <a href={recoveryUrl}>{t("Request another link")}</a>
            </Button>
          </div>
        ) : (
          <form
            className="mt-6 grid gap-4"
            onSubmit={(event) => void submit(event)}
          >
            <div className="grid gap-2">
              <Label htmlFor="new-password">
                {translate("savia.passwordReset.newPassword", {
                  _: "Nueva contraseña",
                })}
              </Label>
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setError(null);
                }}
                disabled={submitting}
                required
                minLength={12}
                aria-invalid={
                  error === "minLength" || error === "mismatch" || undefined
                }
                aria-describedby={
                  error === "minLength" || error === "mismatch"
                    ? "password-length password-reset-error"
                    : "password-length"
                }
              />
              <p id="password-length" className="text-sm text-muted-foreground">
                {t("Password length")}
              </p>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="confirm-password">
                {translate("savia.passwordReset.confirmPassword", {
                  _: "Confirmar contraseña",
                })}
              </Label>
              <Input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                value={confirmation}
                onChange={(event) => {
                  setConfirmation(event.target.value);
                  setError(null);
                }}
                disabled={submitting}
                required
                minLength={12}
                aria-invalid={error === "mismatch" || undefined}
                aria-describedby={
                  error === "mismatch" ? "password-reset-error" : undefined
                }
              />
            </div>
            {error ? (
              <div className="grid gap-2">
                <p
                  id="password-reset-error"
                  role="alert"
                  className="text-sm text-destructive"
                >
                  {error === "minLength"
                    ? translate("savia.passwordReset.errors.minLength", {
                        _: "La contraseña debe tener al menos 12 caracteres.",
                      })
                    : error === "mismatch"
                      ? translate("savia.passwordReset.errors.mismatch", {
                          _: "Las contraseñas no coinciden.",
                        })
                      : error === "link"
                        ? translate("savia.passwordReset.errors.failed", {
                            _: "Este enlace no es válido o ya venció. Solicita otro para continuar.",
                          })
                        : translate("savia.passwordReset.errors.generic", {
                            _: "No fue posible actualizar la contraseña. Inténtalo de nuevo.",
                          })}
                </p>
                {error === "link" ? (
                  <a
                    className="text-sm text-primary underline underline-offset-4"
                    href={recoveryUrl}
                  >
                    {t("Request another link")}
                  </a>
                ) : null}
              </div>
            ) : null}
            <Button
              type="submit"
              disabled={submitting || !token}
              className="min-h-11"
            >
              {submitting
                ? translate("savia.passwordReset.submitting", {
                    _: "Actualizando…",
                  })
                : translate("savia.passwordReset.submit", {
                    _: "Guardar contraseña",
                  })}
            </Button>
          </form>
        )}
      </section>
    </main>
  );
}
