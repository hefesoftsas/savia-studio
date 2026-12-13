import { memo } from "react";
import { recordOptionLabel } from "./record-option-label";
import { intlLocale, useAppLocale, translateMessage } from "@/i18n/core";
import type { AppLocale } from "@/i18n/app-locale";
import { recordListMessages } from "@/i18n/locales/record-list";
import { Star } from "lucide-react";
import type { IFieldConfig } from "@form-eng/core";
import { Badge } from "@/components/ui/badge";
import { formatFieldValue } from "./field-value";
import { RichTextValue } from "./rich-text-field";
type ValueProps = { value: unknown; field: IFieldConfig };
export const FieldValueDisplay = memo(function FieldValueDisplay(
  props: ValueProps,
) {
  return <LocalizedFieldValue {...props} locale={useAppLocale()} />;
});

// Lists already subscribe to locale changes. Avoid a separate store
// subscription on every visible field.
export const LocalizedFieldValue = memo(function LocalizedFieldValue({
  value,
  field,
  locale,
}: ValueProps & { locale: AppLocale }) {
  const uiLocale = intlLocale(locale);

  if (
    field.type === "Rating" &&
    typeof value === "number" &&
    field.config?.ratingStyle !== "number"
  ) {
    const max = Math.max(1, Math.min(10, Number(field.config?.maximum ?? 5)));
    return (
      <span
        role="img"
        aria-label={translateMessage(
          recordListMessages,
          "%{p0} of %{p1}",
          locale,
          { p0: value, p1: max },
        )}
        className="inline-flex flex-wrap gap-0.5"
      >
        {Array.from({ length: max }, (_, index) => (
          <Star
            key={index}
            aria-hidden="true"
            size={16}
            className={
              value > index
                ? "fill-current text-primary"
                : "text-muted-foreground"
            }
          />
        ))}
      </span>
    );
  }
  if (field.type === "RichText" && typeof value === "string" && value.trim())
    return <RichTextValue value={value} />;
  if (field.type === "MultiSelect" && Array.isArray(value) && value.length)
    return (
      <div className="flex flex-wrap gap-1">
        {[...new Set(value.map(String))].map((item) => (
          <Badge
            key={item}
            variant="secondary"
            className="max-w-full whitespace-normal break-words"
          >
            {String(
              recordOptionLabel(
                item,
                field.options,
                uiLocale.startsWith("pt")
                  ? "pt"
                  : uiLocale.startsWith("en")
                    ? "en"
                    : "es",
              ),
            )}
          </Badge>
        ))}
      </div>
    );
  return <>{formatFieldValue(value, field, uiLocale)}</>;
});
