import { appLocales, type AppLocale } from "./app-locale";

type Phrases = { readonly [key: string]: string | Phrases };

// Lazy route imports register only static copy. Each provider still selects
// its own locale, including providers created before the route was loaded.
const phrases = new Map<string, Map<string, string>>();

export function registerRouteMessages(messages: Record<AppLocale, Phrases>) {
  for (const locale of appLocales) {
    const entries = phrases.get(locale) ?? new Map<string, string>();
    function add(prefix: string, group: Phrases) {
      for (const [name, value] of Object.entries(group)) {
        const key = prefix + "." + name;
        if (typeof value === "string") entries.set(key, value);
        else add(key, value);
      }
    }
    add("savia", messages[locale]);
    phrases.set(locale, entries);
  }
}

export function routePhrase(locale: string, key: string) {
  return phrases.get(locale)?.get(key);
}
