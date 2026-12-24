import type { AppLocale } from "@/i18n/app-locale";
import { translateMessage, type MessageCatalog } from "@/i18n/core";

const localNames = {
  "America/Bogota": ["Bogotá", "Bogotá", "Bogotá"],
  "America/Los_Angeles": ["Los Ángeles", "Los Angeles", "Los Angeles"],
  "America/Mexico_City": [
    "Ciudad de México",
    "Mexico City",
    "Cidade do México",
  ],
  "America/New_York": ["Nueva York", "New York", "Nova York"],
  "America/Sao_Paulo": ["São Paulo", "São Paulo", "São Paulo"],
  "Europe/London": ["Londres", "London", "Londres"],
  "Europe/Lisbon": ["Lisboa", "Lisbon", "Lisboa"],
  "Europe/Madrid": ["Madrid", "Madrid", "Madri"],
  "Asia/Tokyo": ["Tokio", "Tokyo", "Tóquio"],
} as const satisfies MessageCatalog;

export function timeZoneCity(zone: string, locale: AppLocale) {
  if (Object.hasOwn(localNames, zone)) {
    return translateMessage(
      localNames,
      zone as keyof typeof localNames,
      locale,
    );
  }
  return zone.split("/").at(-1)?.replaceAll("_", " ") || zone;
}

export const commonTimeZones = [
  "America/Bogota",
  "America/Argentina/Buenos_Aires",
  "America/Lima",
  "America/Los_Angeles",
  "America/Mexico_City",
  "America/New_York",
  "America/Santiago",
  "America/Sao_Paulo",
  "Europe/Lisbon",
  "Europe/London",
  "Europe/Madrid",
  "Asia/Tokyo",
  "UTC",
];

export function citySearchKey(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "")
    .replaceAll("_", " ")
    .toLowerCase()
    .trim();
}
