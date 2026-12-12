import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n/core";
import { workspaceOptionMessages } from "./messages";
export function WorkspaceOptionLoadError({
  retry,
  message,
}: {
  retry?: () => void;
  message?: string;
}) {
  const t = useMessages(workspaceOptionMessages);
  return (
    <main className="mx-auto flex max-w-2xl flex-wrap items-center gap-3 py-8">
      <p role="alert" className="text-muted-foreground">
        {message ?? t("Could not load options.")}
      </p>
      {retry && (
        <Button variant="outline" onClick={retry}>
          {t("Retry")}
        </Button>
      )}
    </main>
  );
}
