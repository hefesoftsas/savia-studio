import type { IFieldConfig } from "@form-eng/core";
import {
  parseMapLocation,
  formatMapLocationSummary,
} from "@savia/studio-shared/map-location-value";
import { recordOptionLabel } from "./record-option-label";

// Number cells in the same table share the current locale. Keep only the
// last formatter so changing locales never grows an application-wide cache.
let decimalFormatter:
  { locale: string; formatter: Intl.NumberFormat } | undefined;
function decimalFormat(locale: string) {
  if (decimalFormatter?.locale !== locale) {
    decimalFormatter = {
      locale,
      formatter: new Intl.NumberFormat(locale, { maximumFractionDigits: 20 }),
    };
  }
  return decimalFormatter.formatter;
}

// A render batch often formats the same columns for every visible row.
// Share only formatter instances, never cell values. Release the batch
// before the next task so local timestamps follow system time zone changes.
function batchFormat<T>() {
  const formats = new Map<string, T>();
  return (key: string, create: () => T) => {
    const cached = formats.get(key);
    if (cached) return cached;
    const formatter = create();
    if (formats.size === 0) queueMicrotask(() => formats.clear());
    if (formats.size < 32) formats.set(key, formatter);
    return formatter;
  };
}

const numberFormat = batchFormat<Intl.NumberFormat>();
const dateFormat = batchFormat<Intl.DateTimeFormat>();

export function currencyFormat(
  locale: string,
  currency: string,
  decimals: number,
) {
  return numberFormat(
    `currency:${locale}:${currency}:${decimals}`,
    () =>
      new Intl.NumberFormat(locale, {
        style: "currency",
        currency,
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }),
  );
}

/** Shared presentation for table cells, record details and form summaries. */
export function formatFieldValue(
  value: unknown,
  field: IFieldConfig,
  locale = "es-CO",
): string {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    (Array.isArray(value) && !value.length)
  )
    return "—";
  const location = parseMapLocation(value);
  if (location) return formatMapLocationSummary(location);
  if (typeof value === "boolean") {
    const language = locale.split("-")[0];
    return language === "pt"
      ? value
        ? "Sim"
        : "Não"
      : language === "en"
        ? value
          ? "Yes"
          : "No"
        : value
          ? "Sí"
          : "No";
  }
  if (
    field.type === "Number" &&
    field.config?.format !== "currency" &&
    typeof value === "number"
  )
    return decimalFormat(locale).format(value);
  if (field.type === "Percentage" && typeof value === "number") {
    const decimals = Number(field.config?.decimals ?? 2);
    return numberFormat(
      `percent:${locale}:${decimals}`,
      () =>
        new Intl.NumberFormat(locale, {
          style: "percent",
          maximumFractionDigits: decimals,
        }),
    ).format(value / 100);
  }
  if (field.type === "Rating")
    return `${value} / ${field.config?.maximum ?? 5}`;
  if (field.type === "Currency" || field.config?.format === "currency") {
    const decimals =
      typeof field.config?.decimals === "number"
        ? field.config.decimals
        : field.config?.integer
          ? 0
          : 2;
    try {
      return currencyFormat(
        locale,
        String(field.config?.currency || "COP"),
        decimals,
      ).format(Number(value));
    } catch {
      return String(value);
    }
  }
  if (field.type === "DateTime" || field.config?.dateTime === true) {
    const date = new Date(String(value));
    return Number.isFinite(date.getTime())
      ? dateFormat(
          `local:${locale}`,
          () =>
            new Intl.DateTimeFormat(locale, {
              dateStyle: "medium",
              timeStyle: "short",
            }),
        ).format(date)
      : String(value);
  }
  if (
    field.type === "DateControl" &&
    /^\d{4}-\d{2}-\d{2}$/.test(String(value))
  ) {
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime())
      ? dateFormat(
          `utc:${locale}`,
          () => new Intl.DateTimeFormat(locale, { timeZone: "UTC" }),
        ).format(date)
      : String(value);
  }
  const label = recordOptionLabel(
    value,
    field.options,
    locale.startsWith("pt") ? "pt" : locale.startsWith("en") ? "en" : "es",
  );
  return Array.isArray(label)
    ? label.join(", ")
    : typeof label === "object"
      ? JSON.stringify(label)
      : String(label);
}
