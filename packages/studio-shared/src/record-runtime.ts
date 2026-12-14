// Runtime record operations must not initialize the designer's schema graph.
import type { IFormConfig, IFieldConfig } from "@form-eng/core";
import type { StudioObject } from "./metadata";
export type {
  StudioObject,
  StudioRecord,
  CollectionCapabilities,
} from "./metadata";

export const recordSurfaces = [
  "modal",
  "drawer",
  "drawer-long",
  "page",
] as const;
export type RecordSurface = (typeof recordSurfaces)[number];
/** Whether Studio stores the collection's records directly. */
export function usesNativeRecordStorage(object: StudioObject): boolean {
  const studio = object.config.studio;
  return !studio?.collection && !studio?.business;
}

export const reservedRecordFields: ReadonlySet<string> = new Set([
  "id",
  "created_at",
  "updated_at",
  "deleted_at",
  "version",
  "constructor",
  "prototype",
  "_version",
]);

export const MAX_BULK_RECORDS = 200;
export const R2_ATTACHMENT_TYPE = "R2Attachment" as const;
export const FORM_HTML_TYPE = "FormHtml" as const;
export const DISPLAY_TEXT_TYPE = "DisplayText" as const;
export const contactFieldFormats = {
  Email: "email",
  Phone: "phone",
  Url: "url",
} as const;

export function fieldTextFormat(field: {
  type: string;
  config?: Record<string, unknown>;
}) {
  if (field.type in contactFieldFormats)
    return contactFieldFormats[field.type as keyof typeof contactFieldFormats];
  const format = field.config?.format;
  return typeof format === "string" ? format : undefined;
}

export function isStaticOptionField(type: string) {
  return type === "Dropdown" || type === "Autocomplete";
}
export const fieldEntries = (object: StudioObject) =>
  (object.config.fieldOrder ?? Object.keys(object.config.fields)).map(
    (name) => [name, object.config.fields[name]] as const,
  );
export function recordSurface(
  object: Pick<StudioObject, "config"> | undefined,
  action: "create" | "edit",
): RecordSurface {
  const screen = object?.config.studio?.screen;
  const mode = action === "create" ? screen?.createMode : screen?.editMode;
  return mode && recordSurfaces.includes(mode) ? mode : "modal";
}
export function isDrawerSurface(mode: RecordSurface): boolean {
  return mode === "drawer" || mode === "drawer-long";
}
export function makeConfig(fields: Record<string, IFieldConfig>): IFormConfig {
  return { version: 2, fields, fieldOrder: Object.keys(fields) };
}
export const stageOptions = [
  "Prospecto",
  "Calificado",
  "Propuesta",
  "Negociación",
  "Ganada",
  "Perdida",
].map((value) => ({ value, label: value }));
export function getPipeline(object: StudioObject) {
  return (
    object.config.studio?.pipeline ??
    (object.config.fields.stage?.type === "Dropdown"
      ? {
          field: "stage",
          amountField: "amount",
          ownerField: "owner",
          wonValues: ["Ganada"],
          lostValues: ["Perdida"],
        }
      : undefined)
  );
}
