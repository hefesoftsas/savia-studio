import polyglotI18nProvider from "ra-i18n-polyglot";
import {
  defaultAppLocale,
  isAppLocale,
  type AppLocale,
} from "@/i18n/app-locale";
import { getAvailableLocales, getMessages } from "@/i18n/locales";
import { routePhrase } from "@/i18n/route-messages";

export const createAppI18nProvider = (
  initialLocale: AppLocale = defaultAppLocale,
) => {
  const provider = polyglotI18nProvider(
    (locale) => getMessages(isAppLocale(locale) ? locale : defaultAppLocale),
    initialLocale,
    [...getAvailableLocales()],
    { allowMissing: true },
  );

  const translate = provider.translate;
  provider.translate = (key, options) => {
    const phrase = routePhrase(provider.getLocale(), key);
    // Polyglot applies the active locale's plural rules and interpolation.
    return phrase === undefined
      ? translate(key, options)
      : translate(key, { ...options, _: phrase });
  };
  return provider;
};

export const i18nProvider = /* @__PURE__ */ createAppI18nProvider();
