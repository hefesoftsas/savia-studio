import type { MessageCatalog } from "../core";

export const loadingMessages = {
  loadingLong: [
    "La carga está tardando más de lo esperado.",
    "This is taking longer than expected.",
    "O carregamento está demorando mais que o esperado.",
  ],
  loadingHelp: [
    "Puedes volver a intentarlo o iniciar sesión de nuevo.",
    "You can retry or sign in again.",
    "Você pode tentar novamente ou entrar outra vez.",
  ],
  retry: ["Reintentar", "Retry", "Tentar novamente"],
  sessionExpired: [
    "Tu sesión ha caducado.",
    "Your session has expired.",
    "Sua sessão expirou.",
  ],
  signInTitle: ["Acceso a Savia", "Savia sign-in", "Acesso à Savia"],
  signInAgain: ["Volver a iniciar sesión", "Sign in again", "Entrar novamente"],
} as const satisfies MessageCatalog;

export const oauthCallbackMessages = {
  invalid: [
    "Este intento de acceso venció o ya se usó.",
    "This sign-in attempt expired or was already used.",
    "Esta tentativa de acesso expirou ou já foi usada.",
  ],
  unavailable: [
    "El servicio de acceso no está disponible por el momento. Inténtalo de nuevo en unos minutos.",
    "Sign-in is temporarily unavailable. Try again in a few minutes.",
    "O serviço de acesso está indisponível no momento. Tente novamente em alguns minutos.",
  ],
  connection: [
    "Comprueba tu conexión a internet e inténtalo de nuevo.",
    "Check your internet connection and try again.",
    "Verifique sua conexão com a internet e tente novamente.",
  ],
  incomplete: [
    "Inténtalo de nuevo en unos instantes.",
    "Please try again in a moment.",
    "Tente novamente em instantes.",
  ],
} as const satisfies MessageCatalog;
