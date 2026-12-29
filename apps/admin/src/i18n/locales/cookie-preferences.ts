import { registerRouteMessages } from "../route-messages";

export const cookiePreferencesMessagesByLocale = {
  en: {
    consent: {
      preferencesHint: "Choose which optional cookies to allow.",
      categoryEssential: "Essential cookies",
      categoryEssentialHint: "Always on for signing in and navigating.",
      categoryAnalytics: "Analytics cookies",
      categoryAnalyticsHint: "Help us understand how people use Savia.",
      categoryMarketing: "Marketing cookies",
      categoryMarketingHint: "Used for campaigns and personalized content.",
      cancel: "Cancel",
      save: "Save preferences",
    },
  },
  es: {
    consent: {
      preferencesHint: "Elige qué cookies no esenciales permites.",
      categoryEssential: "Cookies esenciales",
      categoryEssentialHint:
        "Necesarias para iniciar sesión y navegar. Siempre activas.",
      categoryAnalytics: "Cookies analíticas",
      categoryAnalyticsHint: "Nos ayudan a entender cómo se usa la plataforma.",
      categoryMarketing: "Cookies de marketing",
      categoryMarketingHint: "Se usan para campañas y contenido personalizado.",
      cancel: "Cancelar",
      save: "Guardar preferencias",
    },
  },
  pt: {
    consent: {
      preferencesHint: "Escolha quais cookies opcionais você permite.",
      categoryEssential: "Cookies essenciais",
      categoryEssentialHint: "Sempre ativos para entrar na conta e navegar.",
      categoryAnalytics: "Cookies de análise",
      categoryAnalyticsHint: "Ajudam a entender como as pessoas usam o Savia.",
      categoryMarketing: "Cookies de marketing",
      categoryMarketingHint: "Usados para campanhas e conteúdo personalizado.",
      cancel: "Cancelar",
      save: "Salvar preferências",
    },
  },
} as const;

registerRouteMessages(cookiePreferencesMessagesByLocale);
