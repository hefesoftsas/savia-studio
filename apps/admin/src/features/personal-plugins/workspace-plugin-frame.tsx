import type { ComponentProps } from "react";
import { ErrorBoundary } from "react-error-boundary";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n/core";
import { studioWorkspaceMessages } from "@/i18n/locales/studio-workspace";
import { preloadablePage } from "@/preloadable-page";
import type { CustomPluginFrame as Frame } from "../studio-engine/custom-plugin-frame";

type Props = ComponentProps<typeof Frame>;

// My Day declares the host import even for dashboards without store widgets.
// Only a mounted widget needs the frame, its message bridge and the assistant.
const WidgetFrame = preloadablePage<Props>(async () => ({
  default: (await import("../studio-engine/custom-plugin-frame"))
    .CustomPluginFrame,
})).withPlaceholder(({ title }) => <LoadingFrame title={title} />);

function LoadingFrame({ title }: { title: string }) {
  const t = useMessages(studioWorkspaceMessages);
  return (
    <div role="status" aria-label={title} className="text-muted-foreground">
      {t("Cargando…")}
    </div>
  );
}

export function CustomPluginFrame(props: Props) {
  const t = useMessages(studioWorkspaceMessages);
  return (
    <ErrorBoundary
      resetKeys={[props.pluginId, props.installationVersion, props.src]}
      fallbackRender={({ resetErrorBoundary }) => (
        <div className="space-y-2">
          <p role="alert">{t("Plugin could not be loaded.")}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={resetErrorBoundary}
          >
            {t("Reintentar")}
          </Button>
        </div>
      )}
    >
      <WidgetFrame {...props} />
    </ErrorBoundary>
  );
}
