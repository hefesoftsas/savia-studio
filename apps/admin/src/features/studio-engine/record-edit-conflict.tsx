import { resolveFieldLabel } from "@savia/studio-shared/field-label-values";
import { useAppLocale, useMessages } from "@/i18n/core";
import { recordListMessages } from "@/i18n/locales/record-list";
import {
  fieldEntries,
  type StudioObject,
  type StudioRecord,
} from "@savia/studio-shared/record-runtime";
import { canonicalJson } from "@savia/studio-shared/canonical-json";
import { FieldValueDisplay } from "./field-value-display";

function sameFieldValue(left: unknown, right: unknown) {
  return canonicalJson([left]) === canonicalJson([right]);
}

export function recordMatchesDraftPatch(
  record: StudioRecord,
  patch: Record<string, unknown>,
): boolean {
  const fields = Object.entries(patch);
  return (
    fields.length > 0 &&
    fields.every(
      ([name, value]) =>
        Object.hasOwn(record, name) && sameFieldValue(record[name], value),
    )
  );
}

export function recordDraftPatch(
  validateRecord: typeof import("@savia/studio-shared/record-validation").validateRecord,
  object: StudioObject,
  original: StudioRecord,
  draft: Record<string, unknown>,
  confirmedDraft: Record<string, unknown> | undefined,
) {
  const baseline =
    confirmedDraft ??
    validateRecord(
      object,
      Object.fromEntries(
        fieldEntries(object).map(([name, field]) => [
          name,
          original[name] ??
            field.defaultValue ??
            (field.type === "Toggle" ? false : ""),
        ]),
      ),
    ).data;
  return Object.fromEntries(
    Object.entries(draft).filter(([name, value]) => {
      const field = object.config.fields[name];
      return (
        field &&
        !field.readOnly &&
        !field.config?.formula &&
        !sameFieldValue(baseline[name], value)
      );
    }),
  );
}

export function RecordEditConflictNotice({
  object,
  original,
  latest,
}: {
  object: StudioObject;
  original: StudioRecord;
  latest: StudioRecord;
}) {
  const t = useMessages(recordListMessages);
  const locale = useAppLocale();
  const changed = fieldEntries(object).filter(
    ([name, field]) =>
      !field.hidden &&
      !field.readOnly &&
      !sameFieldValue(original[name], latest[name]),
  );

  return (
    <section
      role="status"
      className="mb-4 space-y-2 rounded-lg border bg-muted/40 p-4 text-sm"
    >
      <p className="font-semibold">{t("Changes on the server")}</p>
      <p className="text-muted-foreground">
        {t(
          "Review these values. Saving your changes replaces only the fields you edited.",
        )}
      </p>
      {changed.length > 0 && (
        <dl className="divide-y">
          {changed.map(([name, field]) => (
            <div key={name} className="grid gap-1 break-words py-2">
              <dt className="font-medium">
                {resolveFieldLabel(field, locale)}
              </dt>
              <dd>
                <FieldValueDisplay field={field} value={latest[name]} />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
