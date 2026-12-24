import { lazy, Suspense, useEffect, useState } from "react";
import { Globe } from "lucide-react";
import { publicQuoteNavigation } from "@savia/release-catalog/sidebar-presets";
import { getSessionGeneration } from "@/auth/session-scope";
import { useOptionalAppServices } from "@/features/assistant/assistant-context";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useMessages } from "@/i18n/core";
import { quotePublicationMessages } from "../public-forms/quote-publication-messages";
import { getStudioRuntime } from "./runtime";

const PublicLinks = lazy(() =>
  import("../public-forms/public-link-manager").then(
    ({ PublicLinkManager }) => ({ default: PublicLinkManager }),
  ),
);
type Entry = { pluginId: string; path?: string; object?: string };
type Collection = { name: string; label: string };

export function publicQuoteTarget(
  entry: Entry,
  objects: readonly Collection[],
) {
  const registration = publicQuoteNavigation.find(
    (item) => item.pluginId === entry.pluginId,
  );
  if (!registration) return;
  if (
    entry.path !== undefined &&
    !registration.screenPaths.includes(entry.path)
  )
    return;
  for (const name of registration.objects) {
    if (entry.path === undefined && name !== entry.object) continue;
    const match = objects.find((object) => object.name === name);
    if (match) return match;
  }
}

/** The host owns publication and management. The plugin never receives a bearer link. */
export function PublicQuoteLauncher({
  entry,
  objects,
}: {
  entry: Entry;
  objects: readonly Collection[];
}) {
  const target = publicQuoteTarget(entry, objects);
  const runtime = getStudioRuntime();
  const tenantId = runtime.tenantId;
  if (!target || !tenantId || !runtime.publicFormTransport) return null;
  return (
    <ManagerAction
      key={[tenantId, target.name, runtime.sessionGeneration].join(":")}
      target={target}
      tenantId={tenantId}
    />
  );
}

function ManagerAction({
  tenantId,
  target,
}: {
  tenantId: number;
  target: Collection;
}) {
  const session = useOptionalAppServices()?.authSession;
  const runtime = getStudioRuntime();
  const t = useMessages(quotePublicationMessages);
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    let current = true;
    setAllowed(false);
    if (!session) return;
    const generation = getSessionGeneration();
    void session
      .getPermissions()
      .then((permissions) => {
        if (!current || generation !== getSessionGeneration()) return;
        setAllowed(
          permissions.canManageIdentity ||
            permissions.memberships.some(
              (member) =>
                (member.tenantId ?? member.agencyId) === tenantId &&
                (member.role === "tenant_admin" ||
                  member.role === "agency_admin"),
            ),
        );
      })
      .catch(() => {
        /* The server will also enforce management privileges. */
      });
    return () => {
      current = false;
    };
  }, [session, tenantId]);
  if (!allowed || !runtime.publicFormTransport || tenantId !== runtime.tenantId)
    return null;
  return (
    <div className="mx-auto flex w-full max-w-7xl justify-end px-3 py-2 sm:px-6">
      <Dialog>
        <DialogTrigger asChild>
          <Button
            variant="outline"
            type="button"
            className="min-h-11 gap-2 max-sm:w-full"
          >
            <Globe className="size-4" aria-hidden="true" />
            {t("launch")}
          </Button>
        </DialogTrigger>
        <DialogContent className="grid max-h-[95dvh] max-w-[calc(100%-1rem)] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-clip p-0 sm:max-w-4xl [&>button]:top-2 [&>button]:right-2 [&>button]:size-11 [&>button]:grid [&>button]:place-items-center">
          <div className="border-b py-4 pl-4 pr-14 sm:pl-6">
            <DialogTitle>{t("launch")}</DialogTitle>
            <DialogDescription className="mt-1">
              {t("launchHint")}
            </DialogDescription>
          </div>
          <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain p-2 sm:p-5">
            <Suspense
              fallback={
                <div role="status" className="p-4">
                  {t("launch")}…
                </div>
              }
            >
              <PublicLinks
                tenantId={tenantId}
                objectName={target.name}
                screenTitle={target.label}
                kind="quote"
                request={runtime.publicFormTransport}
              />
            </Suspense>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
