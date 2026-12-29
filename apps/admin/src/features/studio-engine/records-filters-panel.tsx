import { resolveFieldLabel } from "@savia/studio-shared/field-label-values";
import { useAppLocale, useMessages } from "@/i18n/core";
import { recordListMessages } from "@/i18n/locales/record-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Plus, Trash2 } from "lucide-react";
import {
  fieldEntries,
  type StudioObject,
} from "@savia/studio-shared/record-runtime";

export type RecordsFilterCondition = {
  field: string;
  op: string;
  value?: unknown;
};
export type RecordsFilters = {
  logic: "and" | "or";
  conditions: RecordsFilterCondition[];
};

const FILTER_OPERATORS: Record<string, keyof typeof recordListMessages> = {
  eq: "Igual",
  ne: "Diferente",
  contains: "Contiene",
  startsWith: "Empieza por",
  endsWith: "Termina por",
  gt: "Mayor",
  gte: "Mayor o igual",
  lt: "Menor",
  lte: "Menor o igual",
  empty: "Vacío",
};

const numericTypes = new Set(["Number", "Currency", "Percentage", "Rating"]);
const textOperators = new Set(["contains", "startsWith", "endsWith"]);

function supportsOperator(type: string, op: string) {
  if (type === "Toggle") return ["eq", "ne", "empty"].includes(op);
  return !numericTypes.has(type) || !textOperators.has(op);
}

function newCondition(object: StudioObject, field: string, op = "contains") {
  const type = object.config.fields[field].type;
  return {
    field,
    op: supportsOperator(type, op) ? op : "eq",
    value: type === "Toggle" ? false : "",
  };
}

// Older views could store the untouched “No” option as an empty string.
// Only repair this exact representation, leaving explicit null and list filters intact.
export function restoreRecordFilters(
  object: StudioObject,
  filters: RecordsFilters,
): RecordsFilters {
  return {
    ...filters,
    conditions: filters.conditions.map((condition) =>
      object.config.fields[condition.field]?.type === "Toggle" &&
      (condition.op === "eq" || condition.op === "ne") &&
      condition.value === ""
        ? { ...condition, value: false }
        : condition,
    ),
  };
}

export function hasIncompleteNumericFilter(
  object: StudioObject,
  filters: RecordsFilters,
) {
  return filters.conditions.some(
    ({ field, op, value }) =>
      numericTypes.has(object.config.fields[field]?.type ?? "") &&
      op !== "empty" &&
      value === "",
  );
}

export function RecordsFiltersPanel({
  object,
  filters,
  onFiltersChange,
  onConditionChange,
}: {
  object: StudioObject;
  filters: RecordsFilters;
  onFiltersChange: (next: RecordsFilters) => void;
  onConditionChange: (
    index: number,
    value: Partial<RecordsFilterCondition>,
  ) => void;
}) {
  const t = useMessages(recordListMessages);
  const labelLocale = useAppLocale();

  const fields = fieldEntries(object);
  const firstField = fields[0]?.[0] ?? "";
  return (
    <div className="records-filters-panel">
      <select
        aria-label={t("Combinar filtros")}
        className="select-input"
        value={filters.logic}
        onChange={(event) =>
          onFiltersChange({
            ...filters,
            logic: event.target.value as "and" | "or",
          })
        }
      >
        <option value="and">{t("Cumplir todos (Y)")}</option>
        <option value="or">{t("Cumplir cualquiera (O)")}</option>
      </select>
      {filters.conditions.map((condition, index) => (
        <div className="filter-row" key={`${condition.field}-${index}`}>
          <select
            aria-label={t("Campo del filtro %{p0}", { p0: index + 1 })}
            className="select-input"
            value={condition.field}
            onChange={(event) =>
              onConditionChange(
                index,
                newCondition(object, event.target.value, condition.op),
              )
            }
          >
            {fields.map(([key, field]) => (
              <option key={key} value={key}>
                {resolveFieldLabel(field, labelLocale)}
              </option>
            ))}
          </select>
          <select
            aria-label={t("Operador del filtro %{p0}", { p0: index + 1 })}
            className="select-input"
            value={condition.op}
            onChange={(event) =>
              onConditionChange(index, {
                op: event.target.value,
                ...(object.config.fields[condition.field]?.type === "Toggle" &&
                typeof condition.value !== "boolean"
                  ? { value: false }
                  : {}),
              })
            }
          >
            {Object.entries(FILTER_OPERATORS)
              .filter(
                ([op]) =>
                  op === condition.op ||
                  supportsOperator(
                    object.config.fields[condition.field]?.type ?? "",
                    op,
                  ),
              )
              .map(([value, label]) => (
                <option key={value} value={value}>
                  {t(label)}
                </option>
              ))}
          </select>
          {condition.op !== "empty" &&
            (object.config.fields[condition.field]?.type === "Toggle" ? (
              <select
                aria-label={t("Valor del filtro %{p0}", { p0: index + 1 })}
                value={String(condition.value)}
                onChange={(event) =>
                  onConditionChange(index, {
                    value: event.target.value === "true",
                  })
                }
              >
                <option value="false">{t("No")}</option>
                <option value="true">{t("Sí")}</option>
              </select>
            ) : (
              <Input
                aria-label={t("Valor del filtro %{p0}", { p0: index + 1 })}
                type={
                  numericTypes.has(
                    object.config.fields[condition.field]?.type ?? "",
                  )
                    ? "number"
                    : "text"
                }
                value={String(condition.value ?? "")}
                onChange={(event) =>
                  onConditionChange(index, {
                    value:
                      numericTypes.has(
                        object.config.fields[condition.field]?.type ?? "",
                      ) && event.target.value !== ""
                        ? Number(event.target.value)
                        : event.target.value,
                  })
                }
              />
            ))}
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("Quitar filtro %{p0}", { p0: index + 1 })}
            onClick={() =>
              onFiltersChange({
                ...filters,
                conditions: filters.conditions.filter(
                  (_, current) => current !== index,
                ),
              })
            }
          >
            <Trash2 size={14} />
          </Button>
        </div>
      ))}
      <Button
        variant="outline"
        size="sm"
        disabled={!firstField || filters.conditions.length >= 20}
        onClick={() =>
          onFiltersChange({
            ...filters,
            conditions: [
              ...filters.conditions,
              newCondition(object, firstField),
            ],
          })
        }
      >
        <Plus size={14} />
        {t("Añadir filtro")}
      </Button>
    </div>
  );
}
