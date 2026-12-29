import type { PublicationImpact } from "@savia/studio-shared/publication-impact";
import { useMessages } from "@/i18n/core";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const messages = {
  sync: [
    "Registros que se volverán a sincronizar · %{count}",
    "Records to sync again · %{count}",
    "Registros que serão sincronizados novamente · %{count}",
  ],
  changed: [
    "Campos con nuevos valores",
    "Fields with changed values",
    "Campos com novos valores",
  ],
  workflows: [
    "Flujos nativos activos que escuchan ediciones · %{count}",
    "Active native workflows listening for edits · %{count}",
    "Fluxos nativos ativos que monitoram edições · %{count}",
  ],
  all: ["Cualquier campo", "Any field", "Qualquer campo"],
  missing: [
    "Revisa estos campos ausentes en el nuevo diseño",
    "Review these fields missing from the new design",
    "Revise estes campos ausentes no novo design",
  ],
  more: [
    "Se muestran los primeros 10. Revisa los demás en Flujos.",
    "Showing the first 10. Review the others in Workflows.",
    "Mostrando os 10 primeiros. Confira os demais em Fluxos.",
  ],
  title: [
    "Revisar flujos antes de publicar",
    "Review workflows before publishing",
    "Revisar fluxos antes de publicar",
  ],
  notice: [
    "La migración no activará estos flujos. Las ediciones posteriores seguirán usando las reglas publicadas.",
    "The migration will not trigger these workflows. Later edits will still use the published rules.",
    "A migração não acionará estes fluxos. Edições posteriores continuarão usando as regras publicadas.",
  ],
  changedTitle: [
    "Revisar cambios antes de publicar",
    "Review changes before publishing",
    "Revisar alterações antes de publicar",
  ],
  changedNotice: [
    "La vista previa cambió desde la última revisión. Comprueba el impacto actualizado antes de continuar.",
    "The preview changed since your last review. Check the updated impact before continuing.",
    "A prévia mudou desde a última revisão. Confira o impacto atualizado antes de continuar.",
  ],
  publish: ["Publicar", "Publish", "Publicar"],
  cancel: ["Cancelar", "Cancel", "Cancelar"],
  approve: [
    "Publicar sin ejecutar flujos",
    "Publish without running workflows",
    "Publicar sem executar fluxos",
  ],
} as const;

export function PublicationReview({ impact }: { impact: PublicationImpact }) {
  const t = useMessages(messages);
  const workflows = impact.nativeWorkflows;
  if (
    !impact.valid ||
    impact.presentationOnly ||
    impact.syncRecords === undefined
  )
    return null;
  return (
    <div className="space-y-2 text-sm [overflow-wrap:anywhere]">
      <p>{t("sync", { count: impact.syncRecords })}</p>
      {!!impact.changedFields?.length && (
        <p>
          <strong>{t("changed")}</strong> · {impact.changedFields.join(", ")}
        </p>
      )}
      {!!workflows?.total && (
        <>
          <p>
            <strong>{t("workflows", { count: workflows.total })}</strong>
          </p>
          <ul className="list-disc space-y-1 pl-5">
            {workflows.items.map(
              ({ name, watchedFields, removedFields }, index) => (
                <li key={index}>
                  {name} · {watchedFields.join(", ") || t("all")}
                  {removedFields.length > 0 && (
                    <p className="font-medium text-destructive">
                      {t("missing")} · {removedFields.join(", ")}
                    </p>
                  )}
                </li>
              ),
            )}
          </ul>
          {workflows.total > workflows.items.length && <p>{t("more")}</p>}
        </>
      )}
    </div>
  );
}

export function PublicationReviewDialog({
  impact,
  onCancel,
  onConfirm,
}: {
  impact: PublicationImpact;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useMessages(messages);
  const hasListeners = Boolean(impact.nativeWorkflows?.total);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {t(hasListeners ? "title" : "changedTitle")}
          </DialogTitle>
          <DialogDescription>
            {t(hasListeners ? "notice" : "changedNotice")}
          </DialogDescription>
        </DialogHeader>
        <PublicationReview impact={impact} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            {t("cancel")}
          </Button>
          <Button type="button" onClick={onConfirm}>
            {t(hasListeners ? "approve" : "publish")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
