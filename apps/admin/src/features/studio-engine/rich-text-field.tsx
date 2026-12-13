import { useMessages } from "@/i18n/core";
import { recordListMessages } from "@/i18n/locales/record-list";
import { lazy, Suspense, useRef, useState } from "react";
import type { IFieldProps } from "@form-eng/core";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

// Keep the field readable while the renderer loads or if a chunk is
// unavailable offline. React escapes the source, including raw HTML.
function PlainText({ value }: { value: string }) {
  return <span className="whitespace-pre-wrap break-words">{value}</span>;
}
const Markdown = lazy(() =>
  import("./rich-text-markdown").catch(() => ({ default: PlainText })),
);

export function RichTextValue({ value }: { value: unknown }) {
  const text = String(value ?? "");
  if (!text.trim()) return null;
  return (
    <Suspense fallback={<PlainText value={text} />}>
      <Markdown value={text} />
    </Suspense>
  );
}

export function RichTextField(props: IFieldProps) {
  const t = useMessages(recordListMessages);

  const ref = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState(false);
  const value = typeof props.value === "string" ? props.value : "";
  const id = String(props.config?.inputId ?? props.fieldName);
  function format(before: string, after = before) {
    if (props.readOnly) return;
    const start = ref.current?.selectionStart ?? value.length;
    const end = ref.current?.selectionEnd ?? start;
    props.setFieldValue?.(
      props.fieldName!,
      value.slice(0, start) +
        before +
        value.slice(start, end) +
        after +
        value.slice(end),
    );
    ref.current?.focus();
  }
  if (props.readOnly) return <RichTextValue value={value} />;
  return (
    <div className="space-y-2">
      <div
        role="group"
        aria-label={t("Text formatting")}
        className="flex flex-wrap gap-1"
      >
        {(
          [
            [t("Bold"), "**", "**"],
            [t("Italic"), "*", "*"],
            [t("Bullet list"), "\n- ", ""],
            [t("Numbered list"), "\n1. ", ""],
            [t("Link"), "[", "](https://)"],
          ] as const
        ).map(([label, before, after]) => (
          <Button
            key={label}
            type="button"
            variant="outline"
            size="sm"
            disabled={preview}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => format(before, after)}
          >
            {label}
          </Button>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-pressed={preview}
          onClick={() => setPreview(!preview)}
        >
          {preview ? t("Edit") : t("Preview")}
        </Button>
      </div>
      {preview ? (
        <RichTextValue value={value} />
      ) : (
        <Textarea
          ref={ref}
          id={id}
          name={props.fieldName}
          aria-labelledby={`${id}_label`}
          aria-describedby={`${id}_help`}
          aria-invalid={!!props.error}
          aria-required={props.required}
          required={props.required}
          rows={6}
          maxLength={Number(props.config?.maxLength ?? 100000)}
          value={value}
          onChange={(event) =>
            props.setFieldValue?.(props.fieldName!, event.target.value)
          }
        />
      )}
      <p id={`${id}_help`} className="text-sm text-muted-foreground">
        {t(
          "Use the formatting buttons or Markdown. Preview shows the formatted text.",
        )}
      </p>
    </div>
  );
}
