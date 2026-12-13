import englishMessages from "ra-language-english";
import portugueseMessages from "ra-language-pt-br";
import type { TranslationMessages } from "ra-core";
import { isAppLocale, type AppLocale } from "@/i18n/app-locale";
import { mergeMessages } from "@/i18n/merge-messages";
import { spanishRaMessages } from "@/i18n/locales/ra-es";
import { saviaMessagesByLocale } from "@/i18n/locales/savia";

const overrides = { en: {}, es: spanishRaMessages, pt: portugueseMessages };
const localeMessages: Partial<Record<AppLocale, TranslationMessages>> = {};

export function getMessages(locale: AppLocale): TranslationMessages {
  const language = isAppLocale(locale) ? locale : "es";
  return (localeMessages[language] ??= mergeMessages(
    englishMessages,
    overrides[language],
    saviaMessagesByLocale[language],
  ));
}

export function getAvailableLocales() {
  return [
    { locale: "es", name: "Español" },
    { locale: "en", name: "English" },
    { locale: "pt", name: "Português" },
  ] as const;
}
