import { format, formatDistanceToNowStrict } from "date-fns";
import { es } from "date-fns/locale/es";
import { ptBR } from "date-fns/locale/pt-BR";
import type { FlowsLocale } from "@/savia/locale";

const locales = { es, pt: ptBR };

export function formatDate(
  date: string | Date,
  locale: FlowsLocale = "en",
): string {
  try {
    return locale === "en"
      ? format(new Date(date), "MMM d, yyyy h:mm a")
      : format(new Date(date), "PP p", { locale: locales[locale] });
  } catch {
    return String(date);
  }
}

export function formatRelativeDate(
  date: string | Date,
  locale: FlowsLocale = "en",
): string {
  try {
    return formatDistanceToNowStrict(new Date(date), {
      addSuffix: true,
      locale: locale === "en" ? undefined : locales[locale],
    });
  } catch {
    return String(date);
  }
}
