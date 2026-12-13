import type { StudioObject } from "./metadata";
import { regexes } from "zod/v4/core";
import {
  DISPLAY_TEXT_TYPE,
  FORM_HTML_TYPE,
  R2_ATTACHMENT_TYPE,
  fieldEntries,
  fieldTextFormat,
  isStaticOptionField,
} from "./record-runtime";
import { resolveFieldLabel, type FieldLabelLocale } from "./field-label-values";
import { availableOptions, type OptionDependency } from "./dependent-options";
import { validateJsonSchema } from "./json-schema";
import { recordValidationMessage } from "./record-validation-messages";
import {
  evaluateCondition,
  isSectionVisible,
  prepareRecord,
  type Condition,
} from "./rules";
import { parseMapLocation } from "./map-location-value";

// Use the same offset-aware pattern as z.iso.datetime, compiled once.
const dateTimePattern = regexes.datetime({ offset: true });

export function validateRecord(
  object: StudioObject,
  input: Record<string, unknown>,
  locale?: FieldLabelLocale,
) {
  const errors: Record<string, string> = {},
    clean: Record<string, unknown> = {};
  let data: Record<string, unknown>;
  try {
    data = prepareRecord(object, input);
  } catch (e) {
    return { data: input, errors: { _form: (e as Error).message } };
  }
  for (const [name, field] of fieldEntries(object)) {
    const fieldLabel = locale ? resolveFieldLabel(field, locale) : field.label;
    if (field.type === R2_ATTACHMENT_TYPE) continue;
    if (field.type === FORM_HTML_TYPE) continue;
    if (field.type === DISPLAY_TEXT_TYPE) continue;
    const c = field.config ?? {},
      value = data[name],
      section = c.section
        ? object.config.studio?.sections?.find((s) => s.id === c.section)
        : undefined,
      sectionVisible = !c.section || isSectionVisible(section, data),
      visible =
        sectionVisible &&
        !field.hidden &&
        evaluateCondition(c.visibleWhen as Condition | undefined, data),
      required =
        visible &&
        (field.required ||
          (!!c.requiredWhen &&
            evaluateCondition(c.requiredWhen as Condition, data)));
    const empty =
      value === undefined ||
      value === null ||
      value === "" ||
      (field.type === "RichText" &&
        typeof value === "string" &&
        !value.trim()) ||
      (Array.isArray(value) && !value.length);
    if (empty) {
      if (required)
        errors[name] =
          `${fieldLabel}: ${recordValidationMessage("required", locale)}`;
      clean[name] =
        c.multiple || field.type === "MultiSelect"
          ? []
          : value === undefined && field.type === "Toggle"
            ? false
            : null;
      continue;
    }
    if (field.type === "DateTime" || c.dateTime === true) {
      if (typeof value !== "string" || !dateTimePattern.test(value))
        errors[name] =
          `${fieldLabel}: ${recordValidationMessage("dateTime", locale)}`;
      else clean[name] = new Date(value).toISOString();
      continue;
    }
    if (field.type === "Time") {
      if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value))
        errors[name] =
          `${fieldLabel}: ${recordValidationMessage("time", locale)}`;
      else clean[name] = value;
      continue;
    }
    if (field.type === "Percentage" || field.type === "Rating") {
      const rating = field.type === "Rating";
      const min = rating ? 1 : Number(c.minimum ?? 0);
      const max = Number(c.maximum ?? (rating ? 5 : 100));
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < min ||
        value > max ||
        (rating && !Number.isInteger(value))
      )
        errors[name] =
          `${fieldLabel}: ${recordValidationMessage(rating ? "integerRange" : "numberRange", locale, { min, max })}`;
      else if (!rating) {
        const scaled = value * 10 ** Number(c.decimals ?? 2);
        if (
          !Number.isFinite(scaled) ||
          Math.abs(scaled - Math.round(scaled)) >
            Number.EPSILON * Math.max(1, Math.abs(scaled)) * 8
        )
          errors[name] =
            `${fieldLabel}: ${recordValidationMessage("decimals", locale, { decimals: Number(c.decimals ?? 2) })}`;
      }
      clean[name] = value;
      continue;
    }
    if (field.type === "MultiSelect") {
      const allowed = new Set(
        field.options?.map((option) => option.value) ?? [],
      );
      if (
        !Array.isArray(value) ||
        value.length > 500 ||
        value.some((item) => typeof item !== "string" || !allowed.has(item))
      )
        errors[name] =
          `${fieldLabel}: ${recordValidationMessage("options", locale)}`;
      else clean[name] = [...new Set(value)];
      continue;
    }
    if (c.multiple) {
      if (
        !Array.isArray(value) ||
        value.some((v) => typeof v !== "string") ||
        value.length > 500
      )
        errors[name] =
          `${fieldLabel}: ${recordValidationMessage("records", locale)}`;
      else clean[name] = [...new Set(value)];
      continue;
    }
    if (
      (field.type === "Number" || field.type === "Currency") &&
      (typeof value !== "number" || !Number.isFinite(value))
    )
      errors[name] =
        `${fieldLabel}: ${recordValidationMessage("number", locale)}`;
    else if (
      (field.type === "Number" || field.type === "Currency") &&
      c.integer &&
      !Number.isInteger(value)
    )
      errors[name] =
        `${fieldLabel}: ${recordValidationMessage("integer", locale)}`;
    else if (field.type === "Toggle" && typeof value !== "boolean")
      errors[name] =
        `${fieldLabel}: ${recordValidationMessage("boolean", locale)}`;
    else if (field.type === "MapLocation") {
      const location = parseMapLocation(value);
      if (!location)
        errors[name] =
          `${fieldLabel}: ${recordValidationMessage("map", locale)}`;
      else clean[name] = location;
      continue;
    } else if (
      !["Number", "Currency", "Toggle", "MapLocation"].includes(field.type) &&
      typeof value !== "string"
    )
      errors[name] =
        `${fieldLabel}: ${recordValidationMessage("text", locale)}`;
    else if (
      isStaticOptionField(field.type) &&
      !c.relation &&
      !c.collectionRelation &&
      !c.collectionOptions &&
      !availableOptions(
        field.options,
        c.optionsWhen as OptionDependency | undefined,
        data,
      ).some((o) => o.value === value)
    )
      errors[name] =
        `${fieldLabel}: ${recordValidationMessage("option", locale)}`;
    else if (
      field.type === "DateControl" &&
      (typeof value !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        Number.isNaN(Date.parse(value)) ||
        new Date(value).toISOString().slice(0, 10) !== value)
    )
      errors[name] =
        `${fieldLabel}: ${recordValidationMessage("date", locale)}`;
    else if (
      fieldTextFormat(field) === "email" &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value))
    )
      errors[name] =
        `${fieldLabel}: ${recordValidationMessage("email", locale)}`;
    else if (
      fieldTextFormat(field) === "phone" &&
      !/^\+?[\d ()-]{5,30}$/.test(String(value))
    )
      errors[name] =
        `${fieldLabel}: ${recordValidationMessage("phone", locale)}`;
    else if (fieldTextFormat(field) === "url") {
      try {
        const u = new URL(String(value));
        if (!["https:", "http:"].includes(u.protocol)) throw 0;
      } catch {
        errors[name] =
          `${fieldLabel}: ${recordValidationMessage("url", locale)}`;
      }
    }
    if (
      typeof value === "number" &&
      ((typeof c.minimum === "number" && value < c.minimum) ||
        (typeof c.maximum === "number" && value > c.maximum))
    )
      errors[name] =
        `${fieldLabel}: ${recordValidationMessage("range", locale)}`;
    if (typeof value === "string") {
      const max =
          typeof c.maxLength === "number"
            ? c.maxLength
            : field.type === "RichText"
              ? 100000
              : 10000,
        min = typeof c.minLength === "number" ? c.minLength : 0;
      if (value.length < min || value.length > max)
        errors[name] =
          `${fieldLabel}: ${recordValidationMessage("length", locale, { min, max })}`;
      if (
        c.pattern &&
        typeof c.pattern === "string" &&
        !new RegExp(c.pattern, "u").test(value)
      )
        errors[name] =
          `${fieldLabel}: ${recordValidationMessage("pattern", locale)}`;
    }
    if (c.jsonSchema && typeof value === "string") {
      try {
        const parsed = JSON.parse(value),
          issues = validateJsonSchema({}, c.jsonSchema as any, parsed);
        if (issues.length) errors[name] = `${fieldLabel}: ${issues.join("; ")}`;
        else {
          clean[name] = JSON.stringify(parsed);
          continue;
        }
      } catch (e) {
        errors[name] =
          `${fieldLabel}: ${recordValidationMessage("json", locale, { detail: (e as Error).message })}`;
      }
    }
    if (c.validationSchema && !c.jsonSchema) {
      try {
        const issues = validateJsonSchema({}, c.validationSchema as any, value);
        if (issues.length) errors[name] = `${fieldLabel}: ${issues.join("; ")}`;
      } catch (e) {
        errors[name] = `${fieldLabel}: ${(e as Error).message}`;
      }
    }
    clean[name] = value;
  }
  for (const name of Object.keys(input))
    if (!object.config.fields[name])
      errors[name] = recordValidationMessage("unknown", locale, { name });
  return { errors, data: clean };
}
