import { useRef, useState } from "react";
import { FileDiff } from "lucide-react";
import { useMessages } from "@/i18n/core";
import type { SolutionPackage } from "@savia/studio-shared/solution-package";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api } from "./api";
import { solutionCurrentExportMessages } from "./solution-current-export-messages";

type ExportPreview = {
  manifest: SolutionPackage;
  changes: {
    object: string;
    field?: string;
    kind: "added" | "removed" | "changed";
  }[];
};

export function SolutionCurrentExport({
  id,
  installedVersion,
  disabled,
  isCurrent,
  onDownload,
}: {
  id: string;
  installedVersion: string;
  disabled: boolean;
  isCurrent: () => boolean;
  onDownload: (manifest: SolutionPackage) => void;
}) {
  const t = useMessages(solutionCurrentExportMessages);
  const [open, setOpen] = useState(false);
  const [version, setVersion] = useState("");
  const [preview, setPreview] = useState<ExportPreview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const versionValid =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) &&
    version.length <= 30;
  function changeOpen(next: boolean) {
    request.current++;
    setOpen(next);
    setVersion("");
    setPreview(null);
    setError("");
    setBusy(false);
  }
  async function inspect() {
    if (!versionValid || !isCurrent()) return;
    const currentRequest = ++request.current;
    setBusy(true);
    setError("");
    setPreview(null);
    try {
      const response = await api<{ data: ExportPreview }>(
        `/solutions/${encodeURIComponent(id)}/current-export`,
        "POST",
        { version },
      );
      if (currentRequest === request.current && isCurrent())
        setPreview(response.data);
    } catch (cause) {
      if (currentRequest === request.current && isCurrent())
        setError(
          cause instanceof Error
            ? cause.message
            : t("No se pudieron preparar los cambios."),
        );
    } finally {
      if (currentRequest === request.current && isCurrent()) setBusy(false);
    }
  }
  return (
    <>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="size-8"
        disabled={disabled}
        aria-label={t("Exportar configuración actual")}
        title={t("Exportar configuración actual")}
        onClick={() => changeOpen(true)}
      >
        <FileDiff aria-hidden="true" />
      </Button>
      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Exportar configuración actual")}</DialogTitle>
            <DialogDescription>
              {t(
                "La exportación incluye únicamente esquemas locales compatibles. No incluye registros ni credenciales.",
              )}
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void inspect();
            }}
          >
            <Label htmlFor={`solution-export-version-${id}`}>
              {t("Nueva versión")}
            </Label>
            <Input
              id={`solution-export-version-${id}`}
              value={version}
              maxLength={30}
              placeholder={installedVersion}
              disabled={busy}
              onChange={(event) => {
                setVersion(event.target.value);
                setPreview(null);
                setError("");
              }}
            />
            <p className="text-sm text-muted-foreground">
              {t("Indica una versión superior a la instalada.")}
            </p>
            <Button type="submit" disabled={busy || !versionValid}>
              {t("Revisar diferencias")}
            </Button>
          </form>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {preview && (
            <section className="space-y-3">
              <h3 className="font-medium">
                {t("Versión del paquete")} {preview.manifest.version}
              </h3>
              {preview.changes.length ? (
                <ul className="list-inside list-disc text-sm">
                  {preview.changes.map((change) => (
                    <li
                      key={
                        change.object + "." + (change.field ?? "") + change.kind
                      }
                    >
                      {change.object}
                      {change.field ? "." + change.field : ""} ·{" "}
                      {t(
                        change.kind === "added"
                          ? "Añadido"
                          : change.kind === "removed"
                            ? "Eliminado"
                            : "Modificado",
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{t("Sin diferencias de esquema")}</p>
              )}
              <Button
                type="button"
                onClick={() => {
                  if (isCurrent()) {
                    onDownload(preview.manifest);
                    changeOpen(false);
                  }
                }}
              >
                {t("Descargar configuración")}
              </Button>
            </section>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
