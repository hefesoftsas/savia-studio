import { registerRouteMessages } from "../route-messages";

export const installDialogMessagesByLocale = {
  en: {
    pwa: {
      dialogTitle: "Install Savia on your device",
      dialogSubtitle:
        "Install Savia as an application for quick access from your desktop or home screen and full-screen experience.",
      iosTitle: "Install Savia on your device",
      iosSubtitle:
        "Install Savia as an application for quick access from your home screen and full-screen experience.",
      gotIt: "Got it",
    },
  },
  es: {
    pwa: {
      dialogTitle: "Instalar Savia en tu dispositivo",
      dialogSubtitle:
        "Instala Savia como aplicación para acceder rápidamente desde tu escritorio o pantalla de inicio y utilizarla a pantalla completa.",
      iosTitle: "Instalar Savia en tu dispositivo",
      iosSubtitle:
        "Instala Savia como aplicación para acceder rápidamente desde tu pantalla de inicio y utilizarla a pantalla completa.",
      gotIt: "Entendido",
    },
  },
  pt: {
    pwa: {
      dialogTitle: "Instalar o Savia no seu dispositivo",
      dialogSubtitle:
        "Instale o Savia como aplicativo para acessar rapidamente da sua área de trabalho ou tela inicial e usar em tela cheia.",
      iosTitle: "Instalar o Savia no seu dispositivo",
      iosSubtitle:
        "Instale o Savia como aplicativo para acessar rapidamente da sua tela inicial e usar em tela cheia.",
      gotIt: "Entendido",
    },
  },
} as const;

registerRouteMessages(installDialogMessagesByLocale);
