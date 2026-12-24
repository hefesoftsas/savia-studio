import { useSyncExternalStore } from "react";

export type FlowsLocale = "es" | "en" | "pt";

let locale: FlowsLocale = "en";
const listeners = new Set<() => void>();

export function setFlowsLocale(value: unknown) {
  if (value !== "es" && value !== "en" && value !== "pt") return;
  if (typeof document !== "undefined") document.documentElement.lang = value;
  if (locale === value) return;
  locale = value;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useFlowsLocale() {
  return useSyncExternalStore<FlowsLocale>(
    subscribe,
    () => locale,
    () => "en",
  );
}

export function translateFlowsMessage(
  messages: Readonly<Record<string, readonly string[]>>,
  locale: FlowsLocale,
  key: string,
  params: Record<string, string | number> = {},
) {
  const index = { es: 0, en: 1, pt: 2 }[locale];
  const message = messages[key]?.[index] ?? key;
  return message.replace(/%\{([^}]+)\}/g, (token, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name)
      ? String(params[name])
      : token,
  );
}
