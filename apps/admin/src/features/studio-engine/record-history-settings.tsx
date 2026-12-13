import { useMessages } from "@/i18n/core";
import { recordListMessages } from "@/i18n/locales/record-list";
import { useState } from "react";
import type { StudioObject } from "@savia/studio-shared/metadata";
import { preloadablePage } from "@/preloadable-page";
import { canPreloadRoutes } from "@/route-preload";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { collectionCapabilities } from "./collection-capabilities";
import { historyScope, supportsRecordHistory } from "./record-history-client";

const HistoryForm = preloadablePage(
  () => import("./record-history-settings-form"),
);
const SettingsForm = HistoryForm.withLoading(function LoadingSettings() {
  const t = useMessages(recordListMessages);
  return <p role="status">{t("Cargando configuración…")}</p>;
});

function prepareHistoryForm() {
  if (canPreloadRoutes()) void HistoryForm.preload().catch(() => undefined);
}

export default function RecordHistorySettingsButton({
  object,
}: {
  object: StudioObject;
}) {
  const t = useMessages(recordListMessages);

  const [open, setOpen] = useState(false);
  if (!supportsRecordHistory(object) || !collectionCapabilities(object).schema)
    return null;
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onPointerEnter={prepareHistoryForm}
        onFocus={prepareHistoryForm}
        onClick={() => setOpen(true)}
      >
        {t("Configurar historial")}
      </Button>
      {open && (
        <Dialog open onOpenChange={setOpen}>
          <DialogContent
            className="max-h-[85dvh] overflow-y-auto"
            aria-describedby="history-settings-description"
          >
            <DialogHeader>
              <DialogTitle>
                {t("Historial de")} {object.label}
              </DialogTitle>
              <DialogDescription id="history-settings-description">
                {t(
                  "Selecciona los campos cuyos cambios quieres conservar. El seguimiento empieza al activarlo.",
                )}
              </DialogDescription>
            </DialogHeader>
            <SettingsForm
              key={`${historyScope()}:${object.name}`}
              object={object}
            />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
