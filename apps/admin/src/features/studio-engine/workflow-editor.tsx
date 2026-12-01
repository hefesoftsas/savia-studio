import { useMessages } from "@/i18n/core";
import { automationMessages } from "@/i18n/locales/automation";
import { WorkflowDestinationPicker } from "./workflow-webhooks";
import { TriggerConditions } from "./workflow-trigger-conditions";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fieldEntries, type StudioObject } from "@savia/studio-shared/metadata";
import {
  workflowScheduleStartFromInput,
  type WorkflowDefinition,
  type WorkflowNode,
  type WorkflowValue,
} from "@savia/studio-shared/workflows";

export const stepLabels: Record<
  WorkflowNode["type"],
  keyof typeof automationMessages
> = {
  webhook: "Enviar webhook",
  condition: "Condición",
  transform: "Transformar datos",
  query: "Consultar registros",
  create: "Crear registro",
  update: "Actualizar registro",
  task: "Crear tarea",
  notification: "Notificación interna",
  delay: "Esperar",
};
export function newStep(
  type: WorkflowNode["type"],
  id: string,
  collection: string,
): WorkflowNode {
  const base = { id };
  switch (type) {
    case "webhook":
      return {
        ...base,
        type,
        destinationId: "",
        destinationRevision: 1,
        values: {},
      };
    case "condition":
      return { ...base, type, left: "", operator: "eq", right: "" };
    case "transform":
      return { ...base, type, values: {} };
    case "query":
      return { ...base, type, collection, field: "", value: "", limit: 20 };
    case "create":
      return { ...base, type, collection, values: {} };
    case "update":
      return {
        ...base,
        type,
        collection,
        recordId: { ref: "trigger.id" },
        values: {},
      };
    case "task":
      return {
        ...base,
        type,
        title: "",
        assignee: { ref: "system.owner" },
        dueDays: 1,
      };
    case "notification":
      return { ...base, type, title: "", assignee: { ref: "system.owner" } };
    case "delay":
      return { ...base, type, seconds: 60 };
  }
}
export function ValueInput({
  label,
  value,
  onChange,
  variables,
}: {
  label: string;
  value: WorkflowValue;
  onChange: (v: WorkflowValue) => void;
  variables: string[];
}) {
  const t = useMessages(automationMessages);

  const id = useId(),
    kind =
      value === null
        ? "null"
        : typeof value === "object"
          ? "concat" in value
            ? "concat"
            : "dateOffset" in value
              ? "dateOffset"
              : "ref"
          : typeof value;
  return (
    <div className="wf-value">
      <label htmlFor={id}>{label}</label>
      <div>
        <select
          aria-label={t("Tipo de %{label}", { label: label })}
          value={kind}
          onChange={(e) =>
            onChange(
              e.target.value === "concat"
                ? { concat: [""] }
                : e.target.value === "dateOffset"
                  ? { dateOffset: { value: "", days: 0 } }
                  : e.target.value === "ref"
                    ? { ref: variables[0] ?? "system.owner" }
                    : e.target.value === "number"
                      ? 0
                      : e.target.value === "boolean"
                        ? false
                        : e.target.value === "null"
                          ? null
                          : "",
            )
          }
        >
          <option value="string">{t("Texto")}</option>
          <option value="number">{t("Número")}</option>
          <option value="boolean">{t("Sí / No")}</option>
          <option value="null">{t("Vacío")}</option>
          <option value="ref">{t("Variable")}</option>
          <option value="concat">{t("Combinar textos")}</option>
          <option value="dateOffset">{t("Desplazar fecha")}</option>
        </select>
        {typeof value === "object" && value && "concat" in value ? (
          <fieldset>
            <legend>{t("Partes del texto")}</legend>
            {value.concat.map((part, index) => (
              <div key={index}>
                <ValueInput
                  label={t("Parte %{value0}", { value0: index + 1 })}
                  value={part}
                  variables={variables}
                  onChange={(next) =>
                    onChange({
                      concat: value.concat.map((item, i) =>
                        i === index ? next : item,
                      ),
                    })
                  }
                />
                <Button
                  variant="ghost"
                  disabled={value.concat.length === 1}
                  onClick={() =>
                    onChange({
                      concat: value.concat.filter((_, i) => i !== index),
                    })
                  }
                >
                  {t("Quitar parte")}
                </Button>
              </div>
            ))}
            <Button
              variant="outline"
              disabled={value.concat.length >= 12}
              onClick={() => onChange({ concat: [...value.concat, ""] })}
            >
              {t("Añadir parte")}
            </Button>
          </fieldset>
        ) : typeof value === "object" && value && "dateOffset" in value ? (
          <fieldset>
            <legend>{t("Fecha relativa")}</legend>
            <ValueInput
              label={t("Fecha base")}
              value={value.dateOffset.value}
              variables={variables}
              onChange={(next) =>
                onChange({ dateOffset: { ...value.dateOffset, value: next } })
              }
            />
            <label>
              {t("Días antes (negativo) o después")}
              <Input
                type="number"
                min={-3660}
                max={3660}
                value={value.dateOffset.days}
                onChange={(e) =>
                  onChange({
                    dateOffset: {
                      ...value.dateOffset,
                      days: Number(e.target.value),
                    },
                  })
                }
              />
            </label>
          </fieldset>
        ) : kind === "boolean" ? (
          <select
            id={id}
            value={String(value)}
            onChange={(e) => onChange(e.target.value === "true")}
          >
            <option value="true">{t("Sí")}</option>
            <option value="false">{t("No")}</option>
          </select>
        ) : kind !== "null" ? (
          <Input
            id={id}
            type={kind === "number" ? "number" : "text"}
            list={kind === "ref" ? `${id}-options` : undefined}
            value={
              typeof value === "object"
                ? value && "ref" in value
                  ? value.ref
                  : ""
                : String(value)
            }
            onChange={(e) =>
              onChange(
                kind === "ref"
                  ? { ref: e.target.value }
                  : kind === "number"
                    ? Number(e.target.value)
                    : e.target.value,
              )
            }
          />
        ) : null}
      </div>
      <datalist id={`${id}-options`}>
        {variables.map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>
    </div>
  );
}
function Mappings({
  values,
  onChange,
  fields,
  variables,
}: {
  values: Record<string, WorkflowValue>;
  onChange: (v: Record<string, WorkflowValue>) => void;
  fields: string[];
  variables: string[];
}) {
  const t = useMessages(automationMessages);

  return (
    <fieldset>
      <legend>{t("Valores de salida")}</legend>
      {Object.entries(values).map(([key, value], index) => (
        <div className="wf-mapping" key={index}>
          {fields.length ? (
            <select
              aria-label={t("Campo %{value0}", { value0: index + 1 })}
              value={key}
              onChange={(e) => {
                const next = { ...values };
                delete next[key];
                next[e.target.value] = value;
                onChange(next);
              }}
            >
              <option value={key}>{key}</option>
              {fields
                .filter((f) => f !== key && !Object.hasOwn(values, f))
                .map((f) => (
                  <option key={f}>{f}</option>
                ))}
            </select>
          ) : (
            <Input
              aria-label={t("Campo %{value0}", { value0: index + 1 })}
              value={key}
              onChange={(e) => {
                const next = Object.fromEntries(
                  Object.entries(values).map(([k, v]) => [
                    k === key ? e.target.value : k,
                    v,
                  ]),
                );
                onChange(next);
              }}
            />
          )}
          <ValueInput
            label={t("Valor %{value0}", { value0: index + 1 })}
            value={value}
            onChange={(v) => onChange({ ...values, [key]: v })}
            variables={variables}
          />
          <Button
            variant="ghost"
            onClick={() => {
              const next = { ...values };
              delete next[key];
              onChange(next);
            }}
            aria-label={t("Quitar campo %{key}", { key: key })}
          >
            {t("Quitar")}
          </Button>
        </div>
      ))}
      <Button
        variant="outline"
        onClick={() => {
          const key =
            fields.find((f) => !Object.hasOwn(values, f)) ??
            `value_${Object.keys(values).length + 1}`;
          onChange({ ...values, [key]: "" });
        }}
      >
        {t("Añadir valor")}
      </Button>
    </fieldset>
  );
}
export function TriggerEditor({
  definition,
  onChange,
  objects,
}: {
  definition: WorkflowDefinition;
  onChange: (v: WorkflowDefinition) => void;
  objects: StudioObject[];
}) {
  const t = useMessages(automationMessages);

  const trigger = definition.trigger;
  const set = (value: WorkflowDefinition["trigger"]) =>
    onChange({ ...definition, trigger: value });
  return (
    <fieldset className="wf-trigger">
      <legend>{t("Cuándo se inicia")}</legend>
      <label>
        {t("Disparador")}
        <select
          value={trigger.type}
          onChange={(e) => {
            const type = e.target.value as typeof trigger.type;
            set(
              type === "manual" || type === "webhook"
                ? { type }
                : type === "schedule"
                  ? {
                      type,
                      intervalMinutes: 60,
                      startAt: new Date().toISOString(),
                    }
                  : type === "updated" || type === "created_or_updated"
                    ? {
                        type,
                        collection: objects[0]?.name ?? "",
                        changedFields: [],
                      }
                    : { type, collection: objects[0]?.name ?? "" },
            );
          }}
        >
          <option value="manual">{t("Acción manual")}</option>
          <option value="webhook">{t("Webhook recibido")}</option>
          <option value="created">{t("Registro creado")}</option>
          <option value="updated">{t("Registro actualizado")}</option>
          <option value="created_or_updated">
            {t("Registro creado o actualizado")}
          </option>
          <option value="deleted">{t("Registro eliminado")}</option>
          <option value="schedule">{t("Programación")}</option>
        </select>
      </label>
      {trigger.type === "webhook" ? (
        <p className="wf-muted">
          {t(
            "Un sistema externo inicia este flujo mediante una solicitud autenticada.",
          )}
        </p>
      ) : trigger.type !== "schedule" ? (
        <label>
          {t("Colección")}
          <select
            value={trigger.collection ?? ""}
            onChange={(e) =>
              set({
                ...trigger,
                collection: e.target.value || undefined,
                ...("conditions" in trigger || trigger.type !== "manual"
                  ? { conditions: [] }
                  : {}),
                ...("changedFields" in trigger ? { changedFields: [] } : {}),
              } as typeof trigger)
            }
          >
            <option value="">
              {trigger.type === "manual"
                ? t("Sin registro asociado")
                : t("Selecciona una colección")}
            </option>
            {objects.map((o) => (
              <option key={o.name} value={o.name}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <>
          <label>
            {t("Intervalo en minutos")}
            <Input
              type="number"
              min={1}
              value={trigger.intervalMinutes}
              onChange={(e) =>
                set({ ...trigger, intervalMinutes: Number(e.target.value) })
              }
            />
          </label>
          <label>
            {t("Inicio (UTC)")}
            <Input
              type="datetime-local"
              required
              aria-invalid={!trigger.startAt}
              value={trigger.startAt.slice(0, 16)}
              onChange={(e) =>
                set({
                  ...trigger,
                  startAt: workflowScheduleStartFromInput(e.target.value),
                })
              }
            />
          </label>
        </>
      )}
      {trigger.type === "updated" || trigger.type === "created_or_updated" ? (
        <label>
          {t("Campos que deben cambiar")}
          <select
            multiple
            value={trigger.changedFields}
            onChange={(e) =>
              set({
                ...trigger,
                changedFields: Array.from(
                  e.target.selectedOptions,
                  (o) => o.value,
                ),
              })
            }
          >
            {fieldEntries(
              objects.find((o) => o.name === trigger.collection) ??
                ({ config: { fields: {} } } as StudioObject),
            ).map(([key, field]) => (
              <option key={key} value={key}>
                {field.label}
              </option>
            ))}
          </select>
          <small>
            {t(
              "Sin selección: cualquier cambio de datos. Basta con que cambie uno de los campos seleccionados.",
            )}
          </small>
          {trigger.type === "created_or_updated" && (
            <small>
              {t(
                "Al crear, se evalúan las condiciones sin exigir cambios en estos campos.",
              )}
            </small>
          )}
        </label>
      ) : null}
      {trigger.type === "deleted" && (
        <p className="wf-muted">
          {t(
            "El flujo recibe los datos del registro eliminado. Vaciar la papelera no vuelve a iniciarlo.",
          )}
        </p>
      )}
      {trigger.type === "created" ||
      trigger.type === "updated" ||
      trigger.type === "created_or_updated" ||
      trigger.type === "deleted" ? (
        <TriggerConditions
          conditions={trigger.conditions ?? []}
          mode={trigger.conditionMode ?? "all"}
          fields={[
            ...fieldEntries(
              objects.find((o) => o.name === trigger.collection) ??
                ({ config: { fields: {} } } as StudioObject),
            ).map(([name, field]) => ({ name, label: field.label })),
            { name: "id", label: t("ID del registro") },
          ]}
          onChange={(conditions) => set({ ...trigger, conditions })}
          onModeChange={(conditionMode) => set({ ...trigger, conditionMode })}
        />
      ) : null}
    </fieldset>
  );
}
export function StepEditor({
  node,
  definition,
  objects,
  onChange: patch,
}: {
  node: WorkflowNode;
  definition: WorkflowDefinition;
  objects: StudioObject[];
  onChange: (patch: Partial<WorkflowNode>) => void;
}) {
  const t = useMessages(automationMessages);
  const object =
    "collection" in node
      ? objects.find((o) => o.name === node.collection)
      : undefined;
  const fields = object ? fieldEntries(object).map(([key]) => key) : [];
  const trigger = definition.trigger;
  const triggerObject =
    "collection" in trigger
      ? objects.find((o) => o.name === trigger.collection)
      : undefined;
  const variables = [
    "system.owner",
    "system.workspace",
    "trigger.id",
    ...(["created", "updated", "created_or_updated", "deleted"].includes(
      trigger.type,
    )
      ? ["system.eventType"]
      : []),
    ...(triggerObject
      ? fieldEntries(triggerObject).map(([key]) => `trigger.${key}`)
      : []),
    ...definition.nodes
      .filter((n) => n.id !== node.id)
      .flatMap((n) =>
        n.type === "transform"
          ? Object.keys(n.values).map((k) => `steps.${n.id}.${k}`)
          : n.type === "webhook"
            ? [`steps.${n.id}.status`, `steps.${n.id}.body`]
            : n.type === "query"
              ? [`steps.${n.id}.count`]
              : [`steps.${n.id}.id`],
      ),
  ];
  const destination = (label: string, key: "next" | "otherwise") => (
    <label>
      {label}
      <select
        value={(node as { next?: string; otherwise?: string })[key] ?? ""}
        onChange={(e) => patch({ [key]: e.target.value || undefined })}
      >
        <option value="">{t("Finalizar")}</option>
        {definition.nodes
          .filter((n) => n.id !== node.id)
          .map((n) => (
            <option key={n.id} value={n.id}>
              {n.label || t(stepLabels[n.type])} · {n.id}
            </option>
          ))}
      </select>
    </label>
  );
  return (
    <section className="wf-config" aria-label={t("Configuración del paso")}>
      <h3>{t(stepLabels[node.type])}</h3>
      <p className="wf-muted">
        {t("Identificador:")} {node.id}
      </p>
      <label>
        {t("Etiqueta")}
        <Input
          value={node.label ?? ""}
          onChange={(e) => patch({ label: e.target.value })}
        />
      </label>
      {"collection" in node ? (
        <label>
          {t("Colección del paso")}
          <select
            value={node.collection}
            onChange={(e) => patch({ collection: e.target.value })}
          >
            <option value="">{t("Selecciona una colección")}</option>
            {objects.map((o) => (
              <option key={o.name} value={o.name}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {node.type === "condition" ? (
        <>
          <ValueInput
            label={t("Valor a comparar")}
            value={node.left}
            onChange={(v) => patch({ left: v })}
            variables={variables}
          />
          <label>
            {t("Operador")}
            <select
              value={node.operator}
              onChange={(e) =>
                patch({ operator: e.target.value as typeof node.operator })
              }
            >
              {[
                "eq",
                "neq",
                "gt",
                "gte",
                "lt",
                "lte",
                "contains",
                "empty",
                "date_after",
              ].map((op, i) => (
                <option key={op} value={op}>
                  {
                    [
                      t("Igual"),
                      t("Distinto"),
                      t("Mayor"),
                      t("Mayor o igual"),
                      t("Menor"),
                      t("Menor o igual"),
                      t("Contiene"),
                      t("Está vacío"),
                      t("Fecha posterior"),
                    ][i]
                  }
                </option>
              ))}
            </select>
          </label>
          {node.operator !== "empty" ? (
            <ValueInput
              label={t("Comparar con")}
              value={node.right}
              onChange={(v) => patch({ right: v })}
              variables={variables}
            />
          ) : null}
        </>
      ) : null}
      {node.type === "webhook" ? (
        <WorkflowDestinationPicker value={node} onChange={patch} />
      ) : null}
      {"values" in node ? (
        <Mappings
          values={node.values}
          onChange={(values) => patch({ values })}
          fields={fields}
          variables={variables}
        />
      ) : null}
      {node.type === "create" ? (
        <label>
          {t("Evitar duplicados por campo único")}
          <select
            value={node.matchField ?? ""}
            onChange={(e) => patch({ matchField: e.target.value || undefined })}
          >
            <option value="">{t("Crear siempre")}</option>
            {fields
              .filter((field) => {
                const definition = objects.find(
                  (o) => o.name === node.collection,
                )?.config.fields[field];
                return (
                  definition?.config?.unique &&
                  !definition.config.multiple &&
                  ["Textbox", "Dropdown"].includes(definition.type)
                );
              })
              .map((field) => (
                <option key={field} value={field}>
                  {field}
                </option>
              ))}
          </select>
        </label>
      ) : null}
      {node.type === "update" ? (
        <ValueInput
          label={t("ID del registro")}
          value={node.recordId}
          onChange={(v) => patch({ recordId: v })}
          variables={variables}
        />
      ) : null}
      {node.type === "query" ? (
        <>
          <label>
            {t("Campo de búsqueda")}
            <select
              value={node.field}
              onChange={(e) => patch({ field: e.target.value })}
            >
              <option value="">{t("Selecciona un campo")}</option>
              <option value="id">{t("ID del registro")}</option>
              {fields.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
          <ValueInput
            label={t("Valor de búsqueda")}
            value={node.value}
            onChange={(v) => patch({ value: v })}
            variables={variables}
          />
          <label>
            {t("Límite de resultados")}
            <Input
              type="number"
              min={1}
              max={100}
              value={node.limit}
              onChange={(e) => patch({ limit: Number(e.target.value) })}
            />
          </label>
        </>
      ) : null}
      {node.type === "task" || node.type === "notification" ? (
        <>
          <ValueInput
            label={t("Título")}
            value={node.title}
            onChange={(v) => patch({ title: v })}
            variables={variables}
          />
          <ValueInput
            label={t("ID del destinatario")}
            value={node.assignee}
            onChange={(v) => patch({ assignee: v })}
            variables={variables}
          />
        </>
      ) : null}
      {node.type === "task" ? (
        <label>
          {t("Vence en días")}
          <Input
            type="number"
            min={0}
            value={node.dueDays}
            onChange={(e) => patch({ dueDays: Number(e.target.value) })}
          />
        </label>
      ) : null}
      {node.type === "delay" ? (
        <fieldset>
          <legend>{t("Momento de continuación")}</legend>
          <select
            aria-label={t("Tipo de espera")}
            value={node.until === undefined ? "seconds" : "until"}
            onChange={(e) =>
              patch(
                e.target.value === "seconds"
                  ? { seconds: 60, until: undefined }
                  : { seconds: undefined, until: "" },
              )
            }
          >
            <option value="seconds">{t("Duración en segundos")}</option>
            <option value="until">{t("Hasta una fecha UTC")}</option>
          </select>
          {node.until === undefined ? (
            <label>
              {t("Segundos de espera")}
              <Input
                type="number"
                min={1}
                value={node.seconds ?? 60}
                onChange={(e) => patch({ seconds: Number(e.target.value) })}
              />
            </label>
          ) : (
            <ValueInput
              label={t("Continuar en fecha")}
              value={node.until}
              onChange={(value) => patch({ until: value })}
              variables={variables}
            />
          )}
        </fieldset>
      ) : null}
      {destination(
        node.type === "condition" ? t("Si se cumple") : t("Siguiente paso"),
        "next",
      )}
      {node.type === "condition"
        ? destination(t("Si no se cumple"), "otherwise")
        : null}
    </section>
  );
}
