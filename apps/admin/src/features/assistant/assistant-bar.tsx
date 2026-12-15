import {
  lazy,
  Suspense,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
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

const loadPanel = () => import("./assistant-panel");
const AssistantPanel = lazy(loadPanel);
function preparePanel() {
  void loadPanel().catch(() => undefined);
}

export function AssistantBar() {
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
          className={cn(
            "group-has-[[data-hide-assistant-launcher]]/workspace:hidden!",
            "size-11 shrink-0 gap-2.5 rounded-full border border-primary/20 bg-primary p-0 font-medium text-primary-foreground transition-all hover:bg-primary/90",
            "sm:fixed sm:right-6 sm:bottom-6 sm:z-40 sm:h-12 sm:w-auto sm:px-4.5 sm:shadow-xl sm:hover:scale-[1.02] sm:active:scale-[0.98]",
            "sm:group-has-[[data-slot=workspace-notice]]/workspace:static sm:group-has-[[data-slot=workspace-notice]]/workspace:h-8 sm:group-has-[[data-slot=workspace-notice]]/workspace:px-3 sm:group-has-[[data-slot=workspace-notice]]/workspace:shadow-none",
          )}
          onFocus={preparePanel}
          onPointerDown={preparePanel}
          aria-label={t("Abrir asistente")}
        >
          <Sparkles className="size-4" />
          <span className="hidden sm:inline">{t("Asistente")}</span>
        </Button>
      </SheetTrigger>

      {visited && (
        <Suspense
          fallback={
            <SheetContent className="w-full sm:max-w-xl">
              <SheetTitle>
                {externalProvider?.title ?? t("Savia assistant")}
              </SheetTitle>
              <p role="status">{bootstrap("Cargando…")}</p>
            </SheetContent>
          }
        >
          <AssistantPanel open={open} externalProvider={externalProvider} />

        </Suspense>
      )}
    </Sheet>
  );
}
