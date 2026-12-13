import { Share, PlusSquare, Compass, Monitor } from "lucide-react";
import { useMessages, type MessageCatalog } from "@/i18n/core";
import type { PwaPlatform } from "./use-pwa-install";

const instructions = {
  iosStep1Title: [
    "Pulsa el botón de Compartir",
    "Tap the Share button",
    "Toque no botão Compartilhar",
  ],
  iosStep1Desc: [
    "En la barra inferior o superior de Safari, toca",
    "In the bottom or top bar of Safari, tap",
    "Na barra inferior ou superior do Safari, toque em",
  ],
  iosStep2Title: [
    "Añadir a pantalla de inicio",
    "Add to Home Screen",
    "Adicionar à Tela de Início",
  ],
  iosStep2Desc: [
    "Baja por la lista de opciones y pulsa 'Añadir a pantalla de inicio'.",
    "Scroll down the list and tap 'Add to Home Screen'.",
    "Desça na lista e toque em 'Adicionar à Tela de Início'.",
  ],
  macSafariStep1Title: [
    "Abre el menú Archivo",
    "Open the File menu",
    "Abra o menu Arquivo",
  ],
  macSafariStep1Desc: [
    "En la barra superior de tu Mac con Safari activo, haz clic en el menú Archivo.",
    "In the top menu bar of your Mac with Safari active, click the File menu.",
    "Na barra superior do Mac com o Safari ativo, clique no menu Arquivo.",
  ],
  macSafariStep2Title: [
    "Selecciona 'Añadir al Dock…'",
    "Select 'Add to Dock…'",
    "Selecione 'Adicionar ao Dock…'",
  ],
  macSafariStep2Desc: [
    "Savia se instalará como aplicación nativa en tu Dock de macOS.",
    "Savia will be installed as a standalone desktop app in your macOS Dock.",
    "O Savia será instalado como aplicativo nativo no Dock do seu macOS.",
  ],
  androidStep1Title: [
    "Abre el menú de Chrome",
    "Open the Chrome menu",
    "Abra o menu do Chrome",
  ],
  androidStep1Desc: [
    "Toca el icono de tres puntos (⋮) en la esquina superior derecha del navegador.",
    "Tap the three dots icon (⋮) in the top-right corner of the browser.",
    "Toque no ícone de três pontos (⋮) no canto superior direito do navegador.",
  ],
  androidStep2Title: [
    "Instalar aplicación",
    "Install application",
    "Instalar aplicativo",
  ],
  androidStep2Desc: [
    "Selecciona 'Instalar aplicación' o 'Añadir a la pantalla principal'.",
    "Select 'Install application' or 'Add to Home screen'.",
    "Selecione 'Instalar aplicativo' ou 'Adicionar à tela inicial'.",
  ],
  desktopStep1Title: [
    "Icono en la barra de direcciones",
    "Icon in the address bar",
    "Ícone na barra de endereços",
  ],
  desktopStep1Desc: [
    "En Chrome o Edge, busca el icono de instalar (pantalla con flecha) a la derecha de la barra de direcciones.",
    "In Chrome or Edge, click the install icon (monitor with down arrow) on the right of the address bar.",
    "No Chrome ou Edge, procure o ícone de instalação (tela com seta) à direita da barra de endereços.",
  ],
  desktopStep2Title: [
    "O desde el menú del navegador",
    "Or from the browser menu",
    "Ou pelo menu do navegador",
  ],
  desktopStep2Desc: [
    "Haz clic en el menú (⋮) de la esquina superior derecha y selecciona 'Instalar Savia…'.",
    "Click the menu (⋮) in the top-right corner and select 'Install Savia…'.",
    "Clique no menu (⋮) no canto superior direito e selecione 'Instalar Savia…'.",
  ],
} as const satisfies MessageCatalog;

export default function InstallSteps({ platform }: { platform: PwaPlatform }) {
  const t = useMessages(instructions);
  return (
    <div className="space-y-3 py-2">
      {platform === "ios" && (
        <>
          <div className="flex items-start gap-3 rounded-lg border bg-muted/40 p-3">
            <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
              1
            </div>
            <div className="text-sm">
              <p className="font-medium text-foreground">
                {t("iosStep1Title")}
              </p>
              <p className="text-muted-foreground flex items-center gap-1.5 pt-0.5">
                {t("iosStep1Desc")}
                <Share
                  className="inline size-4 text-primary"
                  aria-label="Compartir"
                />
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-lg border bg-muted/40 p-3">
            <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
              2
            </div>
            <div className="text-sm">
              <p className="font-medium text-foreground">
                {t("iosStep2Title")}
              </p>
              <p className="text-muted-foreground pt-0.5">
                {t("iosStep2Desc")}
              </p>
            </div>
          </div>
        </>
      )}

      {platform === "mac-safari" && (
        <>
          <div className="flex items-start gap-3 rounded-lg border bg-muted/40 p-3">
            <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
              1
            </div>
            <div className="text-sm">
              <p className="font-medium text-foreground flex items-center gap-1.5">
                <Compass className="size-4 text-primary" />
                {t("macSafariStep1Title")}
              </p>
              <p className="text-muted-foreground pt-0.5">
                {t("macSafariStep1Desc")}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-lg border bg-muted/40 p-3">
            <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
              2
            </div>
            <div className="text-sm">
              <p className="font-medium text-foreground flex items-center gap-1.5">
                <PlusSquare className="size-4 text-primary" />
                {t("macSafariStep2Title")}
              </p>
              <p className="text-muted-foreground pt-0.5">
                {t("macSafariStep2Desc")}
              </p>
            </div>
          </div>
        </>
      )}

      {platform === "android" && (
        <>
          <div className="flex items-start gap-3 rounded-lg border bg-muted/40 p-3">
            <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
              1
            </div>
            <div className="text-sm">
              <p className="font-medium text-foreground">
                {t("androidStep1Title")}
              </p>
              <p className="text-muted-foreground pt-0.5">
                {t("androidStep1Desc")}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-lg border bg-muted/40 p-3">
            <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
              2
            </div>
            <div className="text-sm">
              <p className="font-medium text-foreground">
                {t("androidStep2Title")}
              </p>
              <p className="text-muted-foreground pt-0.5">
                {t("androidStep2Desc")}
              </p>
            </div>
          </div>
        </>
      )}

      {(platform === "chromium" || platform === "other") && (
        <>
          <div className="flex items-start gap-3 rounded-lg border bg-muted/40 p-3">
            <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
              1
            </div>
            <div className="text-sm">
              <p className="font-medium text-foreground flex items-center gap-1.5">
                <Monitor className="size-4 text-primary" />
                {t("desktopStep1Title")}
              </p>
              <p className="text-muted-foreground pt-0.5">
                {t("desktopStep1Desc")}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-lg border bg-muted/40 p-3">
            <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
              2
            </div>
            <div className="text-sm">
              <p className="font-medium text-foreground">
                {t("desktopStep2Title")}
              </p>
              <p className="text-muted-foreground pt-0.5">
                {t("desktopStep2Desc")}
              </p>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
