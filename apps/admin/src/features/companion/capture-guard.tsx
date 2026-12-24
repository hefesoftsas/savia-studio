import { useContext, useEffect } from "react";
import { UNSAFE_DataRouterContext, useBlocker } from "react-router-dom";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useMessages } from "@/i18n/core";
import { companionMessages } from "@/i18n/locales/companion";

export function DiscardCaptureDialog({
  recording,
  onCancel,
  onDiscard,
}: {
  recording: boolean;
  onCancel: () => void;
  onDiscard: () => void;
}) {
  const t = useMessages(companionMessages);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Discard this recording?")}</DialogTitle>
          <DialogDescription>
            {t(
              recording
                ? "Recording is still in progress. Discarding stops it and deletes the unsaved audio."
                : "This will discard the unsaved audio in this tab.",
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} autoFocus>
            {t("Cancel")}
          </Button>
          <Button variant="destructive" onClick={onDiscard}>
            {t("Discard recording")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// React Admin supplies a data router. The standalone recorder also works
// outside a router and still protects reloads and closing the browser tab.
type GuardProps = {
  enabled: boolean;
  recording: boolean;
  saving: boolean;
};

export function CaptureGuard(props: GuardProps) {
  const { enabled } = props;
  const router = useContext(UNSAFE_DataRouterContext);
  useEffect(() => {
    if (!enabled) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [enabled]);
  return router ? <RouteGuard {...props} /> : null;
}

function RouteGuard({ enabled, recording, saving }: GuardProps) {
  const blocker = useBlocker(enabled);
  useEffect(() => {
    if (saving && blocker.state === "blocked") blocker.reset();
  }, [blocker, saving]);
  if (saving || blocker.state !== "blocked") return null;
  return (
    <DiscardCaptureDialog
      recording={recording}
      onCancel={blocker.reset}
      onDiscard={blocker.proceed}
    />
  );
}
