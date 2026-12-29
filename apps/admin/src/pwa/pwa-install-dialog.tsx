import "@/i18n/locales/pwa-install-dialog";
import { useEffect, useState } from "react";
import { Download, Smartphone } from "lucide-react";
import { useTranslate } from "ra-core";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { PwaPlatform } from "./use-pwa-install";

let steps: typeof import("./pwa-install-steps") | undefined;
function Instructions({ platform }: { platform: PwaPlatform }) {
  const translate = useTranslate();
  const [loaded, setLoaded] = useState(() => steps);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (loaded || failed) return;
    let active = true;
    void import("./pwa-install-steps").then(
      (module) => {
        steps = module;
        if (active) setLoaded(module);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [loaded, failed]);
  if (loaded) return <loaded.default platform={platform} />;
  if (failed)
    return (
      <Button variant="outline" onClick={() => setFailed(false)}>
        {translate("savia.errors.retry")}
      </Button>
    );
  return <p role="status">{translate("ra.message.loading")}</p>;
}

export type PwaInstallDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  platform?: PwaPlatform;
};

export function PwaInstallDialog({
  open,
  onOpenChange,
  platform = "other",
}: PwaInstallDialogProps) {
  const translate = useTranslate();

  if (!open) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <div className="mx-auto mb-2 flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
            {platform === "ios" || platform === "android" ? (
              <Smartphone className="size-6" />
            ) : (
              <Download className="size-6" />
            )}
          </div>
          <DialogTitle className="text-center text-xl">
            {translate("savia.pwa.dialogTitle", {
              _: "Instalar Savia en tu dispositivo",
            })}
          </DialogTitle>
          <DialogDescription className="text-center">
            {translate("savia.pwa.dialogSubtitle", {
              _: "Instala Savia como aplicación para acceder rápidamente desde tu escritorio o pantalla de inicio y trabajar a pantalla completa.",
            })}
          </DialogDescription>
        </DialogHeader>

        <Instructions platform={platform} />

        <DialogFooter className="sm:justify-center">
          <Button
            type="button"
            className="w-full sm:w-auto"
            onClick={() => onOpenChange(false)}
          >
            {translate("savia.pwa.gotIt", {
              _: "Entendido",
            })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
