import { DeploymentRecovery } from "@/pwa/deployment-recovery-ui";
import { isModuleLoadError } from "@/pwa/deployment-recovery";
import type { ErrorInfo } from "react";
import { useTranslate } from "ra-core";
import { Button } from "@/components/ui/button";
import { workspaceRedirectUrl } from "@/auth/workspace-navigation";
import { ApiClientError } from "@/api/api-client";

export function TenantHostMismatchError({
  error,
  resetErrorBoundary,
}: {
  error: Error;
  errorInfo?: ErrorInfo;
  resetErrorBoundary?: (args?: any) => void;
}) {
  const translate = useTranslate();
  const isMismatch =
    error instanceof ApiClientError && error.code === "TENANT_HOST_MISMATCH";
  const destination = isMismatch
    ? workspaceRedirectUrl(new URL(window.location.href), error.details)
    : undefined;

  if (isModuleLoadError(error)) return <DeploymentRecovery />;

  if (isMismatch) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center p-4 text-center">
        <div className="w-full max-w-md space-y-4 rounded-xl border bg-card p-5 wrap-anywhere shadow-sm sm:p-8">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-amber-600 dark:bg-amber-950 dark:text-amber-400">
            <svg
              className="h-6 w-6"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
              />
            </svg>
          </div>
          <h1 className="text-xl font-semibold tracking-tight">
            {translate("savia.errors.tenantMismatchTitle", {
              _: "Espacio de trabajo incorrecto",
            })}
          </h1>
          <p className="text-base text-muted-foreground">
            {translate("savia.errors.tenantMismatchBody", {
              _: "Para continuar, abre el enlace del espacio de trabajo de tu organización.",
            })}
          </p>
          {destination && (
            <div className="pt-2">
              <a
                href={destination}
                className="flex min-h-11 w-full flex-col items-center justify-center gap-1 rounded-md bg-primary px-4 py-3 font-medium text-primary-foreground shadow transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                {translate("savia.errors.goToWorkspace", {
                  _: "Abrir mi espacio",
                })}{" "}
                <bdi dir="ltr" className="max-w-full text-sm font-normal">
                  {new URL(destination).hostname}
                </bdi>
              </a>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center p-4 text-center">
      <div className="w-full max-w-md space-y-4 rounded-xl border bg-card p-5 wrap-anywhere shadow-sm sm:p-8">
        <h1 className="text-xl font-semibold tracking-tight">
          {translate("savia.errors.unexpectedTitle", {
            _: "Ha ocurrido un error inesperado",
          })}
        </h1>
        <p className="text-sm text-muted-foreground">{error.message}</p>
        {resetErrorBoundary && (
          <Button onClick={resetErrorBoundary}>
            {translate("savia.errors.retry", {
              _: "Reintentar",
            })}
          </Button>
        )}
      </div>
    </div>
  );
}
