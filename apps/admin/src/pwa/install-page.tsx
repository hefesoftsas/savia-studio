import { Download } from "lucide-react";
import { SAVIA_LOADING_LOGO } from "@savia/tenant-host/loading";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n/core";
import { PwaInstallDialog } from "./pwa-install-dialog";
import { usePwaInstallAction } from "./use-pwa-install-action";

const messages = {
  description: [
    "Añade Savia a tu pantalla de inicio para abrirla con un toque.",
    "Add Savia to your home screen to open it with a tap.",
    "Adicione o Savia à tela inicial para abri-lo com um toque.",
  ],
  installed: [
    "Abre Savia desde el ícono en tu pantalla de inicio.",
    "Open Savia from the icon on your home screen.",
    "Abra o Savia pelo ícone na tela inicial.",
  ],
  install: ["Instalar Savia", "Install Savia", "Instalar Savia"],
  continue: [
    "Continuar en el navegador",
    "Continue in browser",
    "Continuar no navegador",
  ],
  open: ["Abrir Savia", "Open Savia", "Abrir Savia"],
} as const;

export default function InstallPage() {
  const t = useMessages(messages);
  const { isInstalled, platform, dialogOpen, setDialogOpen, handleInstall } =
    usePwaInstallAction();
  return (
    <main className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center">
      <img src={SAVIA_LOADING_LOGO} alt="" width={88} height={88} />
      <h1 className="mt-5 text-3xl font-semibold tracking-tight text-[#163440]">
        Savia
      </h1>
      <p
        aria-live="polite"
        className="mt-2 max-w-xs text-balance leading-6 text-[#436068]"
      >
        {t(isInstalled ? "installed" : "description")}
      </p>
      {!isInstalled && (
        <Button
          className="mt-7 min-h-12 w-full max-w-64 bg-teal-700 text-base text-white hover:bg-teal-800"
          onClick={handleInstall}
        >
          <Download aria-hidden="true" />
          {t("install")}
        </Button>
      )}
      <Button asChild variant="link" className="mt-2 min-h-11 text-teal-800">
        <a href="/">{t(isInstalled ? "open" : "continue")}</a>
      </Button>
      <PwaInstallDialog
        open={dialogOpen && !isInstalled}
        onOpenChange={setDialogOpen}
        platform={platform}
      />
    </main>
  );
}
