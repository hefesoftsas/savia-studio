import { useEffect, useState, useSyncExternalStore } from "react";
import { preloadablePage } from "@/preloadable-page";
import { canPreloadRoutes } from "@/route-preload";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useMessages } from "@/i18n/core";
import { bootstrapMessages } from "@/i18n/locales/bootstrap";
import { shellUiMessages } from "@/i18n/locales/shell-ui";
import { cn } from "@/lib/utils";
import {
  getPluginAssistantProvider,
  subscribePluginAssistantProvider,
} from "@savia/studio-shared/plugin-assistant-store";

const AssistantPanel = preloadablePage(() => import("./assistant-panel"));
function preparePanel() {
  if (canPreloadRoutes()) void AssistantPanel.preload().catch(() => undefined);
}

export function AssistantBar({
  mobileNavigation = false,
}: {
  mobileNavigation?: boolean;
}) {
  const t = useMessages(shellUiMessages);
  const bootstrap = useMessages(bootstrapMessages);
  // Keep thread state across close/reopen, without mounting it at startup.
  const [visited, setVisited] = useState(false);
  const [open, setOpen] = useState(false);
  const externalProvider = useSyncExternalStore(
    subscribePluginAssistantProvider,
    getPluginAssistantProvider,
    () => null,
  );

  useEffect(() => {
    if (externalProvider) {
      setVisited(true);
      setOpen(true);
    }
  }, [externalProvider]);
  useEffect(() => {
    if (open) void import("./assistant-conversation").catch(() => undefined);
  }, [open]);
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next) setVisited(true);
        else externalProvider?.close();

        setOpen(next);
      }}
    >
      <SheetTrigger asChild>
        <Button
          data-assistant-launcher={mobileNavigation ? undefined : ""}
          variant={mobileNavigation ? "ghost" : "default"}
          className={cn(
            "group-has-[[data-hide-assistant-launcher]]/workspace:hidden!",
            !mobileNavigation &&
              "h-10 shrink-0 gap-2 rounded-lg px-3",
          )}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") preparePanel();
          }}
          onPointerDown={preparePanel}
          aria-label={t("Abrir asistente")}
        >
          <Sparkles className="size-4" />
          <span className={mobileNavigation ? undefined : "hidden sm:inline"}>
            {t("Asistente")}
          </span>
        </Button>
      </SheetTrigger>

      {visited && (
        <AssistantPanel.Route
          pageProps={{ open, externalProvider }}
          fallback={
            <SheetContent className="w-full gap-0 sm:max-w-xl">
              <SheetHeader className="min-h-15 justify-center border-b px-4 py-3 pr-16">
                <SheetTitle className="break-words">
                  {externalProvider?.title ?? t("Savia assistant")}
                </SheetTitle>
              </SheetHeader>
              <p className="p-4 text-sm text-muted-foreground" role="status">
                {bootstrap("Cargando…")}
              </p>
            </SheetContent>
          }
        />
      )}
    </Sheet>
  );
}
