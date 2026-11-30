import { intlLocale, useAppLocale, useMessages } from "@/i18n/core";
import type { AppLocale } from "@/i18n/app-locale";
import { parseLocalizedNumber } from "@/i18n/locale-number";
import { accessMessages } from "@/i18n/locales/access";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import type { AccessCatalog, RoleInput } from "@/api/access-control-client";
import type {
  AccessPredicate,
  Operand,
} from "@savia/studio-shared/access-control";
type Grant = RoleInput["grants"][number];
type Condition = Extract<AccessPredicate, { field: string }>;
const isNumericField = (entry: AccessCatalog[number], field: string) =>
  ["Number", "Currency", "Percentage", "Rating"].includes(
    entry.fieldTypes[field],
  );
const isBooleanField = (entry: AccessCatalog[number], field: string) =>
  ["Checkbox", "Switch"].includes(entry.fieldTypes[field]);
const incompleteOperand = (): Operand => ({ literal: Number.NaN });

function parseConditionNumber(text: string, locale: AppLocale): number {
  const trimmed = text.trim();
  if (!trimmed || trimmed.endsWith(".")) return Number.NaN;
  const number = Number(trimmed);
  if (
    Number.isNaN(number) &&
    locale !== "en" &&
    /^[+-]?\d*,\d+$/.test(trimmed)
  ) {
    return parseLocalizedNumber(trimmed, intlLocale(locale)) ?? Number.NaN;
  }
  return number;
}

const emptyCondition = (): AccessPredicate => ({
  field: "",
  op: "eq",
  value: { literal: "" },
});
const selectClass =
  "h-11 rounded-md border bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring sm:h-9";

function isCreatorPreset(condition: Condition) {
  return (
    condition.field === "$createdBy" &&
    condition.op === "eq" &&
    "variable" in condition.value &&
    condition.value.variable === "principalId"
  );
}

function singleFieldCondition(value: AccessPredicate): Condition | undefined {
  if ("field" in value) return isCreatorPreset(value) ? undefined : value;
  if ("all" in value) return;
  const conditions = "and" in value ? value.and : value.or;
  const first = conditions[0];
  if (conditions.length === 1 && first) return singleFieldCondition(first);
}

function changeComparison(
  condition: Condition,
  op: Condition["op"],
): Condition {
  if (op === condition.op) return condition;
  const { field } = condition;
  if (op === "in")
    return {
      field,
      op,
      values: condition.op === "in" ? condition.values : [condition.value],
    };
  const value =
    condition.op === "in"
      ? ((condition.values.length === 1 ? condition.values[0] : undefined) ??
        incompleteOperand())
      : condition.value;
  const invalidForOrder =
    "literal" in value &&
    (value.literal === null || typeof value.literal === "boolean");
  return {
    field,
    op,
    value: op !== "eq" && invalidForOrder ? incompleteOperand() : value,
  };
}

function OperandEditor({
  operand,
  label,
  numeric,
  boolean,
  editedNumbers,
  onChange,
}: {
  operand: Operand;
  label: string;
  numeric: boolean;
  boolean: boolean;
  editedNumbers: WeakMap<Operand, string>;
  onChange: (operand: Operand) => void;
}) {
  const t = useMessages(accessMessages);
  const locale = useAppLocale();
  if ("variable" in operand || operand.literal === null) {
    const valueLabel =
      "variable" in operand
        ? operand.variable === "tenantId"
          ? "Current workspace ID"
          : "Current user ID"
        : "Empty value";
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>{t(valueLabel)}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange(incompleteOperand())}
        >
          {t("Replace value")}
        </Button>
      </div>
    );
  }
  const { literal } = operand;
  if (boolean || typeof literal === "boolean") {
    return (
      <select
        aria-label={label}
        className={selectClass}
        value={typeof literal === "boolean" ? String(literal) : ""}
        onChange={(event) =>
          onChange(
            event.target.value
              ? { literal: event.target.value === "true" }
              : incompleteOperand(),
          )
        }
      >
        <option value="">{t("Choose a value")}</option>
        <option value="true">{t("True")}</option>
        <option value="false">{t("False")}</option>
      </select>
    );
  }
  const isFiniteLiteral =
    typeof literal === "number" && Number.isFinite(literal);
  const typedNumber = editedNumbers.get(operand);
  const isNumber = numeric || isFiniteLiteral || typedNumber !== undefined;
  const displayLiteral =
    typeof literal === "number" && !isFiniteLiteral ? "" : String(literal);
  return (
    <Input
      aria-label={label}
      className="w-full min-w-0 sm:w-40"
      value={typedNumber ?? displayLiteral}
      onChange={(event) => {
        const text = event.target.value;
        // An incomplete number fails role validation and remains editable as text.
        const next = isNumber
          ? { literal: parseConditionNumber(text, locale) }
          : { literal: text };
        if (isNumber) editedNumbers.set(next, text);
        onChange(next);
      }}
    />
  );
}

export function PredicateEditor({
  value,
  onChange,
  entry,
  numericDrafts,
}: {
  value: AccessPredicate;
  onChange: (p: AccessPredicate) => void;
  entry: AccessCatalog[number];
  numericDrafts?: WeakMap<Operand, string>;
}) {
  const t = useMessages(accessMessages);
  const [editedNumbers] = useState(
    () => numericDrafts ?? new WeakMap<Operand, string>(),
  );
  const numeric = "field" in value && isNumericField(entry, value.field);
  const boolean = "field" in value && isBooleanField(entry, value.field);
  const mode =
    "all" in value
      ? "all"
      : "and" in value
        ? "and"
        : "or" in value
          ? "or"
          : isCreatorPreset(value)
            ? "own"
            : "condition";
  return (
    <div className="space-y-2">
      <select
        aria-label={t("Record scope")}
        className={selectClass}
        value={mode}
        onChange={(e) => {
          const m = e.target.value;
          if (m === "and" || m === "or") {
            const savedConditions =
              "and" in value ? value.and : "or" in value ? value.or : undefined;
            const conditions =
              savedConditions ??
              ("field" in value ? [value] : [emptyCondition()]);
            onChange(m === "and" ? { and: conditions } : { or: conditions });
            return;
          }
          onChange(
            m === "all"
              ? { all: true }
              : m === "own"
                ? {
                    field: "$createdBy",
                    op: "eq",
                    value: { variable: "principalId" },
                  }
                : (singleFieldCondition(value) ?? emptyCondition()),
          );
        }}
      >
        <option value="all">{t("All records")}</option>
        {entry.creatorSupported && (
          <option value="own">{t("Created by the user")}</option>
        )}
        <option value="condition">{t("Matching a condition")}</option>
        <option value="and">{t("All conditions match")}</option>
        <option value="or">{t("Any condition matches")}</option>
      </select>
      {("and" in value || "or" in value) && (
        <div className="ml-2 min-w-0 space-y-3 border-l pl-2 sm:ml-3 sm:pl-3">
          {("and" in value ? value.and : value.or).map((p, i) => (
            <div key={i} className="flex min-w-0 flex-wrap items-start gap-2">
              <PredicateEditor
                entry={entry}
                value={p}
                numericDrafts={editedNumbers}
                onChange={(next) => {
                  const children = [...("and" in value ? value.and : value.or)];
                  children[i] = next;
                  onChange(
                    "and" in value ? { and: children } : { or: children },
                  );
                }}
              />
              <Button
                type="button"
                variant="ghost"
                className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
                onClick={() => {
                  const children = (
                    "and" in value ? value.and : value.or
                  ).filter((_, n) => n !== i);
                  onChange(
                    children.length
                      ? "and" in value
                        ? { and: children }
                        : { or: children }
                      : emptyCondition(),
                  );
                }}
              >
                <Trash2 aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">
                  {t("Remove condition")}
                </span>
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
            onClick={() =>
              onChange(
                "and" in value
                  ? { and: [...value.and, emptyCondition()] }
                  : { or: [...value.or, emptyCondition()] },
              )
            }
          >
            <Plus aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">{t("Add condition")}</span>
          </Button>
        </div>
      )}
      {mode === "condition" && "field" in value && (
        <div className="flex flex-wrap gap-2">
          <select
            aria-label={t("Condition field")}
            className={selectClass}
            value={value.field}
            onChange={(e) => {
              const field = e.target.value;
              const fieldType = entry.fieldTypes[field];
              if (
                fieldType &&
                fieldType === entry.fieldTypes[value.field] &&
                entry.fields.includes(value.field)
              ) {
                onChange({ ...value, field });
                return;
              }
              onChange({
                field,
                op: "eq",
                value:
                  isNumericField(entry, field) || isBooleanField(entry, field)
                    ? incompleteOperand()
                    : { literal: "" },
              });
            }}
          >
            <option value="">{t("Choose a field")}</option>
            {value.field === "$createdBy" && (
              <option value="$createdBy">{t("Record creator")}</option>
            )}
            {entry.fields.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
          <select
            aria-label={t("Comparison")}
            className={selectClass}
            value={value.op}
            onChange={(e) =>
              onChange(
                changeComparison(value, e.target.value as Condition["op"]),
              )
            }
          >
            <option value="eq">{t("equals")}</option>
            <option value="in">{t("is one of")}</option>
            <option value="lt" disabled={boolean}>
              {t("less than")}
            </option>
            <option value="lte" disabled={boolean}>
              {t("at most")}
            </option>
            <option value="gt" disabled={boolean}>
              {t("greater than")}
            </option>
            <option value="gte" disabled={boolean}>
              {t("at least")}
            </option>
          </select>
          {value.op === "in" ? (
            <fieldset className="w-full space-y-2">
              <legend className="sr-only">{t("Condition values")}</legend>
              {value.values.map((operand, index) => (
                <div key={index} className="flex flex-wrap items-center gap-2">
                  <OperandEditor
                    operand={operand}
                    label={t("Value %{position}", { position: index + 1 })}
                    numeric={numeric}
                    boolean={boolean}
                    editedNumbers={editedNumbers}
                    onChange={(next) =>
                      onChange({
                        ...value,
                        values: value.values.map((item, position) =>
                          position === index ? next : item,
                        ),
                      })
                    }
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="max-sm:size-11"
                    disabled={value.values.length === 1}
                    onClick={() =>
                      onChange({
                        ...value,
                        values: value.values.filter(
                          (_, position) => position !== index,
                        ),
                      })
                    }
                  >
                    <Trash2 aria-hidden="true" />
                    <span className="sr-only">{t("Remove value")}</span>
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={value.values.length >= 100}
                onClick={() =>
                  onChange({
                    ...value,
                    values: [...value.values, incompleteOperand()],
                  })
                }
              >
                <Plus aria-hidden="true" />
                {t("Add value")}
              </Button>
            </fieldset>
          ) : (
            <OperandEditor
              operand={value.value}
              label={t("Condition value")}
              numeric={numeric}
              boolean={boolean}
              editedNumbers={editedNumbers}
              onChange={(next) => onChange({ ...value, value: next })}
            />
          )}
        </div>
      )}
    </div>
  );
}
export function GrantEditor({
  entry,
  grants,
  onChange,
}: {
  entry: AccessCatalog[number];
  grants: Grant[];
  onChange: (grants: Grant[]) => void;
}) {
  const t = useMessages(accessMessages);
  const [numericDrafts] = useState(() => new WeakMap<Operand, string>());
  return (
    <section className="space-y-4 border-t py-5">
      <div>
        <h3 className="font-medium">{entry.label}</h3>
        {entry.restricted && (
          <p className="text-sm text-muted-foreground">
            {t(
              "This source does not support configurable permissions. Its existing access rules remain in effect.",
            )}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-3">
        {entry.actions.map((action) => (
          <label
            key={
              action in accessMessages
                ? t(action as keyof typeof accessMessages)
                : action
            }
            className="flex items-center gap-2 text-sm"
          >
            <input
              type="checkbox"
              checked={grants.some((g) => g.action === action)}
              onChange={(e) =>
                onChange(
                  e.target.checked
                    ? [
                        ...grants,
                        {
                          resource: entry.resource,
                          action,
                          predicate: { all: true },
                          fields: [],
                        },
                      ]
                    : grants.filter((g) => g.action !== action),
                )
              }
            />
            {action in accessMessages
              ? t(action as keyof typeof accessMessages)
              : action}
          </label>
        ))}
      </div>
      {grants.map((grant, index) => (
        <div key={index} className="space-y-3 rounded-md bg-muted/40 p-4">
          <h4 className="text-sm font-medium">
            {grant.action in accessMessages
              ? t(grant.action as keyof typeof accessMessages)
              : grant.action}
          </h4>
          {entry.resource.startsWith("collection:") && (
            <PredicateEditor
              entry={entry}
              value={grant.predicate as AccessPredicate}
              numericDrafts={numericDrafts}
              onChange={(predicate) =>
                onChange(
                  grants.map((g, i) =>
                    i === index
                      ? { ...g, predicate: predicate as Grant["predicate"] }
                      : g,
                  ),
                )
              }
            />
          )}
          {entry.fields.length > 0 && (
            <fieldset>
              <legend className="mb-2 text-sm">{t("Allowed fields")}</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {entry.fields.map((field) => (
                  <label
                    key={field}
                    className="flex items-center gap-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={grant.fields.includes(field)}
                      onChange={(e) =>
                        onChange(
                          grants.map((g, i) =>
                            i === index
                              ? {
                                  ...g,
                                  fields: e.target.checked
                                    ? [...g.fields, field]
                                    : g.fields.filter((f) => f !== field),
                                }
                              : g,
                          ),
                        )
                      }
                    />
                    {field}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </div>
      ))}
    </section>
  );
}
