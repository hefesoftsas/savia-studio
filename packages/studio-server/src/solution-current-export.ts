import { z } from "zod";
import { HTTPException } from "hono/http-exception";
import { identifier } from "@savia/studio-shared/metadata";
import { fieldLabelsSchema } from "@savia/studio-shared/field-labels";
import {
  canonicalJson,
  compareSolutionVersions,
  solutionPackageSchema,
  type SolutionPackage,
} from "@savia/studio-shared/solution-package";

const portableField = z
  .object({
    type: z.enum([
      "Textbox",
      "Textarea",
      "RichText",
      "Email",
      "Phone",
      "Url",
      "Number",
      "Currency",
      "Percentage",
      "Rating",
      "Dropdown",
      "MultiSelect",
      "Autocomplete",
      "Toggle",
      "DateControl",
      "DateTime",
      "Time",
    ]),
    label: z.string().min(1).max(100),
    labels: fieldLabelsSchema,
    description: z.string().optional(),
    required: z.boolean().optional(),
    hidden: z.boolean().optional(),
    readOnly: z.boolean().optional(),
    options: z
      .array(
        z
          .object({
            value: z.string().min(1).max(200),
            label: z.string().min(1).max(200),
            labels: fieldLabelsSchema,
          })
          .strict(),
      )
      .max(200)
      .optional(),
    config: z
      .object({
        format: z.enum(["email", "url", "currency", "phone"]).optional(),
        unique: z.boolean().optional(),
        minimum: z.number().optional(),
        maximum: z.number().optional(),
        minLength: z.number().int().min(0).max(100000).optional(),
        maxLength: z.number().int().min(1).max(100000).optional(),
        integer: z.boolean().optional(),
        currency: z.string().trim().min(2).max(10).optional(),
        decimals: z.number().int().min(0).max(6).optional(),
        ratingStyle: z.enum(["stars", "number"]).optional(),
        dateTime: z.boolean().optional(),
        relation: identifier.optional(),
        section: identifier.optional(),
        width: z.union([z.literal(1), z.literal(2)]).optional(),
        multiple: z.boolean().optional(),
        onDelete: z.enum(["restrict", "clear"]).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const portableConfig = z
  .object({
    version: z.literal(2),
    fields: z.record(identifier, portableField),
    fieldOrder: z.array(identifier),
    // Even an untouched layout is included in a draft saved by the designer.
    // Admit declarative layout only. Settings with keys need their own review.
    settings: z.object({}).strict().optional(),
    studio: z
      .object({
        columns: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
        sections: z
          .array(
            z
              .object({
                id: identifier,
                label: z.string().min(1).max(100),
              })
              .strict(),
          )
          .max(20)
          .optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const currentExportRequest = z
  .object({
    version: z
      .string()
      .regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)
      .max(30),
  })
  .strict();

type Change = {
  object: string;
  field?: string;
  kind: "added" | "removed" | "changed";
};
function reject(message: string, status: 404 | 409 | 422 = 422): never {
  throw new HTTPException(status, { message });
}

/** Build a read-only snapshot of the installed package's owned local schemas. */
export async function currentSolutionExport(
  db: D1Database,
  tenant: string,
  id: string,
  version: string,
): Promise<{ manifest: SolutionPackage; changes: Change[] }> {
  // Read ownership and the installed definition in one snapshot without
  // returning the entire manifest once per collection.
  const [installation, collections] = await db.batch([
    db
      .prepare(
        "SELECT manifest,version FROM studio_solution_installations WHERE tenant_id=? AND id=?",
      )
      .bind(tenant, id),
    db
      .prepare(
        `SELECT p.object_name,o.name,o.label,o.description,o.config
      FROM studio_solution_objects p
      LEFT JOIN studio_objects o ON o.tenant_id=p.tenant_id AND o.name=p.object_name
      WHERE p.tenant_id=? AND p.solution_id=? ORDER BY p.object_name`,
      )
      .bind(tenant, id),
  ]);
  const installed = installation.results[0] as
    { manifest: string; version: string } | undefined;
  if (!installed)
    return reject("El paquete no está instalado en este espacio.", 404);
  const previous = solutionPackageSchema.parse(JSON.parse(installed.manifest));
  if (compareSolutionVersions(version, installed.version) <= 0)
    return reject("La versión nueva debe ser mayor que la instalada.", 409);
  if (previous.requires.length)
    return reject(
      "El paquete tiene dependencias externas que no se pueden exportar con esta opción.",
    );

  const owned = collections.results as {
    object_name: string;
    name: string | null;
    label: string | null;
    description: string | null;
    config: string | null;
  }[];
  const byName = new Map(owned.map((row) => [row.object_name, row]));
  const names = new Set(previous.objects.map((object) => object.name));
  if (
    owned.length !== names.size ||
    owned.some((row) => !row.name || !names.has(row.name))
  )
    return reject(
      "Faltan objetos del paquete o su propiedad cambió. Revisa la instalación.",
    );

  const objects = previous.objects.map((object) => {
    const row = byName.get(object.name);
    if (!row || !row.name || !row.label || !row.config)
      return reject("Falta el objeto " + object.name + ".");
    const parsed = portableConfig.safeParse(JSON.parse(row.config));
    if (!parsed.success) {
      const path = parsed.error.issues[0]?.path.join(".") || "config";
      return reject(
        "Configuración no transportable en " +
          row.name +
          "." +
          path +
          ". Revisa sus ajustes antes de exportar.",
      );
    }
    for (const [field, definition] of Object.entries(parsed.data.fields)) {
      const relation = definition.config?.relation;
      if (relation && !names.has(relation))
        return reject(
          "La relación " +
            row.name +
            "." +
            field +
            " depende de una colección externa: " +
            relation +
            ".",
        );
    }
    return {
      name: row.name,
      label: row.label,
      description: row.description ?? "",
      ...(object.labels ? { labels: object.labels } : {}),
      ...(object.descriptions ? { descriptions: object.descriptions } : {}),
      config: parsed.data,
    };
  });
  const manifest = solutionPackageSchema.parse({
    ...previous,
    version,
    objects,
  });
  // Match the exact UTF-8 file written by SolutionManager and its import limit.
  if (
    new TextEncoder().encode(JSON.stringify(manifest, null, 2)).byteLength >
    2 * 1024 * 1024
  )
    return reject(
      "La configuración exportada supera el límite de 2 MB por paquete.",
    );
  const changes: Change[] = [];
  for (const object of manifest.objects) {
    const old = previous.objects.find((item) => item.name === object.name)!;
    if (
      canonicalJson([
        object.label,
        object.description,
        object.labels,
        object.descriptions,
        object.config.fieldOrder,
        object.config.studio,
      ]) !==
      canonicalJson([
        old.label,
        old.description,
        old.labels,
        old.descriptions,
        old.config.fieldOrder,
        old.config.studio,
      ])
    )
      changes.push({ object: object.name, kind: "changed" });
    const fields = new Set([
      ...Object.keys(old.config.fields),
      ...Object.keys(object.config.fields),
    ]);
    for (const field of fields) {
      const before = old.config.fields[field],
        after = object.config.fields[field];
      if (canonicalJson(before ?? null) !== canonicalJson(after ?? null))
        changes.push({
          object: object.name,
          field,
          kind: !before ? "added" : !after ? "removed" : "changed",
        });
    }
  }
  return { manifest, changes };
}
