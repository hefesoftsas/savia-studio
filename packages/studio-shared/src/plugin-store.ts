import { screenNavigationIconSchema } from "./screen-navigation";
import { pluginScreenPathPattern } from "./plugin-screens";
import { mcpMappingSchema } from "./mcp-sources";
import { storeMcpServerSchema } from "./plugin-mcp";
import { z } from "zod";
import {
  extensionManifestSchema,
  type ExtensionManifest,
} from "./extension-package";
import { identifier, supportedTypes } from "./metadata";
import { isServiceSaviaRequestFlow } from "./savia-request-quotes";
import {
  solutionIdSchema,
  solutionPackageSchema,
  type SolutionPackage,
} from "./solution-package";
import { storeDayTaskSchema } from "./day-task-contract";

/**
 * Contrato del Store de plugins por tenant.
 *
 * Un artefacto del store es un ZIP con:
 * - `savia-extension.json` (manifiesto `savia.extension` v1, id con prefijo `custom.`)
 * - `dist/plugin.js` (ESM autocontenido, ver `validatePluginEntrySource`)
 *
 * El JS se ejecuta en un `iframe sandbox="allow-scripts"` sin
 * `allow-same-origin`: no tiene acceso al DOM padre, ni a
 * `localStorage`, ni a la red directa. Solo habla con el host por
 * `postMessage` y el host reenvía a la API ya autorizada.
 */
export const PLUGIN_STORE_MAX_ZIP_BYTES = 6 * 1024 * 1024;
export const PLUGIN_STORE_MAX_ENTRY_BYTES = 2 * 1024 * 1024;
export const PLUGIN_STORE_MANIFEST_PATH = "savia-extension.json";
export const PLUGIN_STORE_ENTRY_PATH = "dist/plugin.js";
export const PLUGIN_STORE_CONFIG_PATH = "store.json";

/**
 * Manifiesto del store: mismo contrato `savia.extension`, pero con
 * cualquier id válido. Antes se exigía el prefijo `custom.`; desde la
 * migración fuera del release, un tenant puede publicar bajo el id
 * original (p. ej. `service.collections`) porque todo el estado es
 * por tenant: solo afecta a su propio espacio. `custom.*` sigue como
 * convención para plugins de terceros.
 */
export const pluginStoreManifestSchema = extensionManifestSchema;

export type PluginStoreManifest = ExtensionManifest;

const FORBIDDEN_ENTRY_PATTERNS: ReadonlyArray<{
  pattern: RegExp;
  message: string;
}> = [
  {
    pattern: /\beval\s*\(/,
    message: "El plugin no puede usar eval().",
  },
  {
    pattern: /new\s+Function\s*\(|[^.\w$]Function\s*\(/,
    message: "El plugin no puede compilar código en tiempo de ejecución.",
  },
  {
    // setTimeout("código") compila igual que eval(); la forma con
    // función sí está permitida.
    pattern: /setTimeout\s*\(\s*["'`]/,
    message: "El plugin no puede diferir código como texto.",
  },
  {
    pattern: /setInterval\s*\(\s*["'`]/,
    message: "El plugin no puede repetir código como texto.",
  },
  {
    pattern: /process\.(env|argv|exit|cwd)/,
    message: "El plugin no puede acceder a process.",
  },
  {
    pattern: /require\s*\(/,
    message: "El plugin debe ser un bundle ESM autocontenido, sin require().",
  },
  {
    pattern: /\b(D1Database|R2Bucket|KVNamespace|DurableObjectNamespace)\b/,
    message: "El plugin no puede acceder a bindings del Worker.",
  },
  {
    // Solo usos reales de API (Deno.x, Bun.x): las palabras sueltas son
    // inertes en el sandbox (p. ej. olfateo de userAgent en una lib).
    pattern: /\b(Deno|Bun)\s*\./,
    message: "El plugin no puede usar runtimes externos.",
  },
  {
    // Imports desnudos (react, lodash, https://...) romperían el sandbox
    // de un solo archivo: todo debe venir empaquetado.
    pattern: /from\s+["'](?![./]|data:|blob:)[^"']+["']/,
    message:
      "El plugin debe ser autocontenido: sin imports desnudos ni URLs remotas.",
  },
  {
    pattern: /import\s*\(\s*["'](?![./]|data:|blob:)[^"']+["']\s*\)/,
    message:
      "El plugin debe ser autocontenido: sin import() dinámico de remotos.",
  },
  {
    // El shell redirige fetch() con rutas relativas (/api/...) al host.
    // Todo lo demás (remotos, variables, Request) está prohibido: en el
    // sandbox opaco solo serviría para exfiltrar.
    pattern: /fetch\s*\(\s*(?:["'`](?!\/)|[^"'`\s)])/,
    message:
      "El plugin solo puede usar fetch() con rutas relativas al host (/api/...).",
  },
  {
    pattern: /XMLHttpRequest|WebSocket|EventSource/,
    message:
      "El plugin no puede abrir conexiones directas: usa el objeto savia del host.",
  },
  {
    pattern: /localStorage|sessionStorage|indexedDB|document\.cookie/,
    message: "El plugin no puede usar almacenamiento del navegador.",
  },
];

export function validatePluginEntrySource(source: string): void {
  const bytes = new TextEncoder().encode(source).length;
  if (bytes === 0) throw new Error("dist/plugin.js está vacío.");
  if (bytes > PLUGIN_STORE_MAX_ENTRY_BYTES)
    throw new Error(
      `dist/plugin.js supera el máximo de ${PLUGIN_STORE_MAX_ENTRY_BYTES} bytes.`,
    );
  for (const { pattern, message } of FORBIDDEN_ENTRY_PATTERNS)
    if (pattern.test(source)) throw new Error(message);
  // Acepta fuente legible y bundles minificados (`export{Ag as render}`).
  // Los plugins solo-widget pueden exportar `widgets` en lugar de render.
  const hasRenderExport =
    /export\s+default\b/.test(source) ||
    /export\s+(async\s+)?function\s+render\b/.test(source) ||
    /export\s+(const|let|var)\s+render\b/.test(source) ||
    /export\s*\{[^}]*\brender\b[^}]*\}/.test(source) ||
    /export\s+(const|let|var)\s+widgets\b/.test(source) ||
    /export\s*\{[^}]*\bwidgets\b[^}]*\}/.test(source);
  if (!hasRenderExport)
    throw new Error(
      "dist/plugin.js debe exportar render(element, savia) o widgets.",
    );
}

export function pluginStoreArtifactKey(
  tenantId: string,
  pluginId: string,
  version: string,
): string {
  const safe = (value: string) => value.replace(/[^a-zA-Z0-9._-]/g, "_");
  return `plugin-store/${safe(tenantId)}/${safe(pluginId)}/${safe(version)}.zip`;
}

/**
 * Texto visible para el asistente. Se valida en la subida y se vuelve a
 * sanear al servir: sin instrucciones, sin sintaxis de enlaces y con
 * topes de longitud. El modelo nunca recibe texto libre del autor más
 * allá de estos campos.
 */
const ASSISTANT_INJECTION_PATTERNS: ReadonlyArray<RegExp> = [
  /ignore\s+(previous|all|your)\s+instructions/i,
  /disregard\s+(previous|all|your)\s+instructions/i,
  /\bsystem\s*:/i,
  /<\||\|>/,
  /\bassistant\s+to\s*=/i,
  /\[.*?\]\(.*?\)/,
  /jailbreak/i,
];

export function assertAssistantText(value: string, field: string): void {
  if (/[\u0000-\u001F\u007F]/.test(value))
    throw new Error(`${field} contiene caracteres de control.`);
  for (const pattern of ASSISTANT_INJECTION_PATTERNS)
    if (pattern.test(value))
      throw new Error(
        `${field} contiene instrucciones o formato no permitido.`,
      );
}

/** Etiqueta y resumen que el asistente muestra de una acción del store. */
export const storeMcpSchema = z
  .object({
    label: z.string().trim().min(1).max(100),
    summary: z.string().trim().min(1).max(300),
  })
  .strict()
  .superRefine((mcp, ctx) => {
    for (const [field, value] of [
      ["label", mcp.label],
      ["summary", mcp.summary],
    ] as const) {
      try {
        assertAssistantText(value, field);
      } catch (error) {
        ctx.addIssue({
          code: "custom",
          path: [field],
          message: error instanceof Error ? error.message : "Invalid text.",
        });
      }
    }
  });

export type StoreMcp = z.infer<typeof storeMcpSchema>;

/** Vuelve a sanear al servir (defensa en profundidad ante datos viejos). */
export function sanitizeAssistantCopy(value: string, max: number): string {
  const normalized = value.replace(/[\u0000-\u001F\u007F]+/g, " ").trim();
  const sliced = normalized.slice(0, max);
  try {
    assertAssistantText(sliced, "texto");
    return sliced;
  } catch {
    return "";
  }
}

export type StoreMcpCatalogAction = {
  id: string;
  kind: "simulation" | "http" | "record-read";
  method?: string;
  assistantActionId?: string;
  label: string;
  summary: string;
};

/** Acciones visibles al asistente, ya saneadas y con prefijo de origen. */
export function storeMcpActions(
  pluginId: string,
  config: StoreJson,
): StoreMcpCatalogAction[] {
  const actions: StoreMcpCatalogAction[] = [];
  for (const action of config.actions) {
    if (
      action.kind !== "simulation" &&
      action.kind !== "http" &&
      action.kind !== "record-read"
    )
      continue;
    if (!("mcp" in action) || !action.mcp) continue;
    if (action.kind === "http" && action.request.method !== "GET") continue;
    const label = sanitizeAssistantCopy(
      `[${pluginId}/${action.id}] ${action.mcp.label}`,
      140,
    );
    const summary = sanitizeAssistantCopy(action.mcp.summary, 300);
    if (!label || !summary) continue;
    actions.push({
      id: action.id,
      kind: action.kind,
      ...(action.kind === "http" ? { method: action.request.method } : {}),
      ...(action.kind === "record-read" && action.assistantActionId
        ? { assistantActionId: action.assistantActionId }
        : {}),
      label,
      summary,
    });
  }
  return actions;
}

/** Acción simulada: el host responde con la plantilla `output`. */
export const storeSimulationActionSchema = z
  .object({
    id: solutionIdSchema,
    kind: z.literal("simulation"),
    output: z.unknown(),
    mcp: storeMcpSchema.optional(),
  })
  .strict();

/** Read one existing record through the host's actor-scoped ACL. */
export const storeRecordReadActionSchema = z
  .object({
    id: solutionIdSchema,
    kind: z.literal("record-read"),
    object: identifier,
    fields: z.array(identifier).min(1).max(40),
    assistantActionId: solutionIdSchema.optional(),
    mcp: storeMcpSchema,
  })
  .strict()
  .superRefine((action, ctx) => {
    if (new Set(action.fields).size !== action.fields.length)
      ctx.addIssue({
        code: "custom",
        path: ["fields"],
        message: "La proyección contiene campos duplicados.",
      });
    if (
      action.fields.some((field) =>
        [
          "id",
          "created_at",
          "updated_at",
          "deleted_at",
          "created_by",
          "_version",
        ].includes(field),
      )
    )
      ctx.addIssue({
        code: "custom",
        path: ["fields"],
        message: "La proyección solo puede incluir campos de datos.",
      });
  });
export type StoreRecordReadAction = z.infer<typeof storeRecordReadActionSchema>;

/**
 * Delegación a una acción compilada del release (p. ej. `service.quotes`
 * para ejecutar flujos savia-request). El host exige que la extensión
 * destino esté disponible en el tenant y reescribe el contexto; los
 * secretos y servicios siguen del lado del release.
 */
export const storeDelegatedActionSchema = z
  .object({
    id: solutionIdSchema,
    kind: z.literal("delegate"),
    extension: solutionIdSchema,
    action: solutionIdSchema,
  })
  .strict();

/**
 * Ejecución nativa de flujos savia-request en el host. La lógica pura
 * (validación, mapeo de input, normalización) vive en el módulo
 * compartido; el host solo aporta el servicio y el contexto.
 * Nunca es de lectura: excluida del asistente.
 */
export const storeSaviaRequestActionSchema = z
  .object({
    id: solutionIdSchema,
    kind: z.literal("savia-request"),
    flows: z.array(z.string().trim().min(1).max(200)).min(1).max(50),
    normalize: z.literal("provider-quote"),
    connectionOptional: z.boolean().default(true),
  })
  .strict()
  .superRefine((action, ctx) => {
    for (const flowId of action.flows) {
      if (!isServiceSaviaRequestFlow(flowId))
        ctx.addIssue({
          code: "custom",
          path: ["flows"],
          message: `Flujo del paquete desconocido: ${flowId}.`,
        });
    }
  });

export type StoreSaviaRequestAction = z.infer<
  typeof storeSaviaRequestActionSchema
>;

export const storeMcpActionSchema = z
  .object({
    id: solutionIdSchema,
    kind: z.literal("mcp"),
    sourceId: z.string().regex(/^[a-z][a-z0-9_]{0,47}$/),
    tool: z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/),
    mapping: mcpMappingSchema,
    inputArguments: z
      .array(
        z
          .string()
          .regex(/^[A-Za-z_][A-Za-z0-9_]{0,99}$/)
          .refine(
            (name) =>
              ![
                "__proto__",
                "constructor",
                "prototype",
                "page",
                "perPage",
              ].includes(name),
          ),
      )
      .max(20)
      .default([]),
  })
  .strict();
export type StoreMcpAction = z.infer<typeof storeMcpActionSchema>;

const monitorField = identifier;
const monitorTemplateTokens = new Set([
  "name",
  "previous",
  "current",
  "deadline",
  "hours",
]);

function validateMonitorTemplate(
  value: string,
  ctx: z.RefinementCtx,
  path: (string | number)[],
) {
  const tokens = value.match(/\{[^{}]*\}/g) ?? [];
  for (const token of tokens) {
    const name = token.slice(1, -1);
    if (!monitorTemplateTokens.has(name))
      ctx.addIssue({
        code: "custom",
        path,
        message: `Token de plantilla no permitido: ${token}.`,
      });
  }
  if (
    value.replace(/\{[^{}]*\}/g, "").includes("{") ||
    value.replace(/\{[^{}]*\}/g, "").includes("}")
  )
    ctx.addIssue({
      code: "custom",
      path,
      message: "Las plantillas solo admiten tokens literales documentados.",
    });
}

export const storeRecordMonitorSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-z0-9_-]+$/),
    collection: identifier,
    actionId: solutionIdSchema,
    lookup: z
      .object({
        field: monitorField,
        argument: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,99}$/),
      })
      .strict(),
    matchField: monitorField,
    status: z
      .object({
        field: monitorField,
        resultFields: z.array(z.string().trim().min(1).max(100)).min(1).max(20),
      })
      .strict(),
    deadline: z
      .object({
        field: monitorField,
        resultFields: z.array(z.string().trim().min(1).max(100)).min(1).max(20),
      })
      .strict(),
    enabledField: monitorField,
    checkedAtField: monitorField,
    errorField: monitorField,
    titleField: monitorField,
    intervalMinutes: z.number().int().min(15).max(1440).default(60),
    reminderHours: z
      .array(z.number().int().positive().max(2160))
      .max(20)
      .default([168, 72, 24])
      .refine((values) => new Set(values).size === values.length, {
        message: "Las horas de recordatorio deben ser únicas.",
      }),
    timeZone: z.enum(["UTC", "America/Bogota"]).default("America/Bogota"),
    pauseWhen: z
      .object({
        field: monitorField,
        values: z.array(z.string().trim().min(1).max(100)).min(1).max(50),
      })
      .strict()
      .optional(),
    notifications: z
      .object({
        changedTitle: z.string().trim().min(1).max(500),
        changedBody: z.string().max(4000),
        deadlineChangedTitle: z.string().trim().min(1).max(500).optional(),
        deadlineChangedBody: z.string().trim().min(1).max(4000).optional(),
        closingTitle: z.string().trim().min(1).max(500),
        closingBody: z.string().max(4000),
        connectionTitle: z.string().trim().min(1).max(500),
        connectionBody: z.string().max(4000),
      })
      .strict(),
  })
  .strict()
  .superRefine((monitor, ctx) => {
    const { deadlineChangedTitle, deadlineChangedBody } = monitor.notifications;
    if (
      (deadlineChangedTitle === undefined) !==
      (deadlineChangedBody === undefined)
    )
      ctx.addIssue({
        code: "custom",
        path: [
          "notifications",
          deadlineChangedTitle === undefined
            ? "deadlineChangedTitle"
            : "deadlineChangedBody",
        ],
        message:
          "Configure both the title and body of the deadline change notice.",
      });
    for (const [key, value] of Object.entries(monitor.notifications))
      if (value !== undefined)
        validateMonitorTemplate(value, ctx, ["notifications", key]);
  });

export type StoreRecordMonitor = z.infer<typeof storeRecordMonitorSchema>;

export const storeActionSchema = z.union([
  storeSimulationActionSchema,
  storeRecordReadActionSchema,
  storeDelegatedActionSchema,
  storeMcpActionSchema,
  z.lazy(() => storeHttpActionSchema),
  z.lazy(() => storeSaviaRequestActionSchema),
]);

const storeHostSchema = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .regex(
    /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/i,
    "Host no válido (dominio o *.dominio).",
  );

const storeJsonFieldSchema = z
  .object({
    type: z.enum(["string", "number", "boolean"]),
    enum: z
      .array(z.union([z.string(), z.number(), z.boolean()]))
      .max(50)
      .optional(),
  })
  .strict();

/**
 * Conector declarativo: el tenant guarda valores (incluidos secretos
 * cifrados) y el host los inyecta como `{{connection.*}}` al ejecutar.
 * `allowedHosts` delimita a dónde puede llamar (exacto o `*.dominio`).
 */
export const storeConnectorSchema = z
  .object({
    id: solutionIdSchema,
    label: z.string().trim().min(1).max(100),
    secretFields: z
      .array(z.string().trim().min(1).max(100))
      .max(30)
      .default([])
      .refine((fields) => new Set(fields).size === fields.length, {
        message: "Campos secretos duplicados.",
      }),
    configSchema: z
      .object({
        type: z.literal("object"),
        required: z
          .array(z.string().trim().min(1).max(100))
          .max(50)
          .default([]),
        properties: z.record(z.string(), storeJsonFieldSchema).default({}),
      })
      .strict()
      .superRefine((schema, ctx) => {
        for (const name of schema.required) {
          if (!schema.properties[name])
            ctx.addIssue({
              code: "custom",
              path: ["required"],
              message: `Requerido sin declarar: ${name}.`,
            });
        }
      }),
    allowedHosts: z.array(storeHostSchema).max(20).default([]),
    /**
     * Permite además el host del `endpoint` configurado por el tenant.
     * Para puertos migrados cuyo proveedor varía por tenant; exige el
     * campo `endpoint` y nunca acepta metadatos cloud.
     */
    allowConfiguredHost: z.boolean().default(false),
  })
  .strict()
  .superRefine((connector, ctx) => {
    for (const field of connector.secretFields) {
      if (!connector.configSchema.properties[field])
        ctx.addIssue({
          code: "custom",
          path: ["secretFields"],
          message: `Secreto sin declarar en el esquema: ${field}.`,
        });
    }
    if (
      connector.allowConfiguredHost &&
      connector.configSchema.properties["endpoint"] === undefined
    )
      ctx.addIssue({
        code: "custom",
        path: ["allowConfiguredHost"],
        message: "Requiere el campo endpoint en el esquema.",
      });
  });

/**
 * Pantalla aportada por el plugin: el host renderiza su iframe en la
 * ruta normal del objeto/vista cuando el plugin está activo,
 * reemplazando la vista CRM (igual que las pantallas compiladas).
 */
const storeCollectionScreenSchema = z
  .object({
    object: identifier,
    lookupFields: z.array(identifier).max(100).optional(),
    icon: screenNavigationIconSchema.optional(),
    view: z.string().trim().min(1).max(100).default("records"),
    hidden: z.boolean().default(false),
    offline: z.boolean().optional(),
    dayTask: storeDayTaskSchema.optional(),
  })
  .strict();

const storeNamedScreenSchema = z
  .object({
    id: identifier,
    path: z.string().regex(pluginScreenPathPattern),
    label: z.string().trim().min(1).max(100),
    labels: z
      .object({
        es: z.string().trim().min(1).max(100).optional(),
        en: z.string().trim().min(1).max(100).optional(),
        pt: z.string().trim().min(1).max(100).optional(),
      })
      .strict()
      .optional(),
    icon: screenNavigationIconSchema.optional(),
    hidden: z.boolean().default(false),
    object: identifier.optional(),
    nativeView: z.literal("calendar").optional(),
  })
  .strict();

export const storeScreenSchema = z.union([
  storeCollectionScreenSchema,
  storeNamedScreenSchema,
]);

export type StoreScreen = z.infer<typeof storeScreenSchema>;

export const storeNavigationSubmenuSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .max(48)
      .regex(/^[a-z0-9_-]+$/),
    label: z.string().trim().min(1).max(60),
    labels: z
      .object({
        es: z.string().trim().min(1).max(60).optional(),
        en: z.string().trim().min(1).max(60).optional(),
        pt: z.string().trim().min(1).max(60).optional(),
      })
      .strict()
      .optional(),
    screens: z.array(identifier).min(1).max(50),
  })
  .strict();

export type StoreNavigationSubmenu = z.infer<
  typeof storeNavigationSubmenuSchema
>;

export const storeNavigationSectionSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .regex(/^[a-z0-9_-]+$/),
    label: z.string().trim().min(1).max(40),
    labels: z
      .object({
        es: z.string().trim().min(1).max(40).optional(),
        en: z.string().trim().min(1).max(40).optional(),
        pt: z.string().trim().min(1).max(40).optional(),
      })
      .strict()
      .optional(),
    order: z.number().int().min(0).max(9999).optional(),
    screens: z.array(identifier).max(50).default([]),
    submenus: z.array(storeNavigationSubmenuSchema).max(20).default([]),
  })
  .strict()
  .superRefine((section, ctx) => {
    if (section.screens.length === 0 && section.submenus.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["screens"],
        message: "La sección de navegación debe incluir pantallas o submenús.",
      });
    }
    const submenuIds = new Set<string>();
    for (const [index, submenu] of section.submenus.entries()) {
      if (submenuIds.has(submenu.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["submenus", index, "id"],
          message: `Submenú duplicado: ${submenu.id}.`,
        });
      }
      submenuIds.add(submenu.id);
    }
  });

export type StoreNavigationSection = z.infer<
  typeof storeNavigationSectionSchema
>;

export const storeNavigationSchema = z
  .object({
    sections: z.array(storeNavigationSectionSchema).min(1).max(20),
  })
  .strict()
  .superRefine((navigation, ctx) => {
    const sectionIds = new Set<string>();
    for (const [index, section] of navigation.sections.entries()) {
      if (sectionIds.has(section.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["sections", index, "id"],
          message: `Sección de navegación duplicada: ${section.id}.`,
        });
      }
      sectionIds.add(section.id);
    }
  });

export type StoreNavigation = z.infer<typeof storeNavigationSchema>;

/**
 * Paquete de automatización declarativo. El contenido profundo se
 * valida al preparar (igual que los compilados); aquí solo estructura.
 */
export const storeWorkflowBundleSchema = z
  .object({
    id: z.string().trim().min(1).max(200),
    label: z.string().trim().min(1).max(200),
    description: z.string().max(2000).default(""),
    collections: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
    fields: z
      .array(
        z
          .object({
            collection: z.string().trim().min(1).max(200),
            optional: z.boolean().optional(),
            fields: z.record(z.string(), z.unknown()),
          })
          .strict(),
      )
      .max(100)
      .default([]),
    workflows: z
      .array(
        z
          .object({
            key: z.string().trim().min(1).max(200),
            name: z.string().trim().min(1).max(200),
            definition: z.unknown(),
          })
          .strict(),
      )
      .max(100)
      .default([]),
  })
  .strict();

export type StoreWorkflowBundle = z.infer<typeof storeWorkflowBundleSchema>;

/**
 * Widget de Mi Día aportado por el plugin. El host lo renderiza en un
 * iframe llamando a `widgets[id](element, savia, widget)` de la
 * entrada (con `render` como respaldo).
 */
export const storeWidgetSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-z0-9_-]+$/),
    collection: identifier,
    title: z
      .object({
        es: z.string().trim().min(1).max(100),
        en: z.string().trim().min(1).max(100).optional(),
        pt: z.string().trim().min(1).max(100).optional(),
      })
      .strict(),
  })
  .strict();

export type StoreWidget = z.infer<typeof storeWidgetSchema>;
export const storeCollectionSchema = z
  .object({
    object: z.unknown(),
    requiredFields: z
      .record(
        identifier,
        z
          .object({
            types: z.array(z.enum(supportedTypes)).min(1),
            required: z.boolean().optional(),
            optionValues: z.array(z.string().trim().min(1).max(200)).optional(),
          })
          .strict(),
      )
      .default({}),
  })
  .strict();

const storeHttpActionSchema = z
  .object({
    id: solutionIdSchema,
    kind: z.literal("http"),
    connector: solutionIdSchema,
    connectionOptional: z.boolean().default(false),
    request: z
      .object({
        method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]),
        url: z.string().trim().min(1).max(2000),
        headers: z.record(z.string(), z.string()).default({}),
        body: z.unknown().optional(),
      })
      .strict(),
    mcp: storeMcpSchema.optional(),
  })
  .strict();

/** A preset never chooses credentials or dispatches another plugin's action. */
export function pluginMcpEffect(
  action: z.output<typeof registryStoreActionSchema>,
): "read" | "write" | undefined {
  switch (action.kind) {
    case "record-read":
    case "simulation":
    case "mcp":
      return "read";
    case "savia-request":
      return action.connectionOptional ? "write" : undefined;
    case "http":
      return !action.connectionOptional
        ? undefined
        : ["GET", "HEAD"].includes(action.request.method)
          ? "read"
          : "write";
    default:
      return undefined;
  }
}

const registryStoreActionSchema = z.union([
  storeActionSchema,
  z.object({ id: solutionIdSchema, kind: z.literal("hosted") }).strict(),
  z
    .object({
      id: solutionIdSchema,
      kind: z.literal("runner"),
      jobKind: solutionIdSchema,
      operation: z.enum(["enqueue", "status", "cancel"]),
    })
    .strict(),
]);

const storeJsonBaseSchema = z
  .object({
    format: z.literal("savia.store"),
    personalScreen: z
      .enum([
        "pages",
        "bookings",
        "my-day",
        "companion-recordings",
        "office-suite",
      ])
      .optional(),
    formatVersion: z.literal(1),
    actions: z.array(storeActionSchema).max(20).default([]),
    mcpServers: z.array(storeMcpServerSchema).max(10).optional(),
    connectors: z.array(storeConnectorSchema).max(10).default([]),
    documentDownloads: z
      .object({ allowedHosts: z.array(storeHostSchema).min(1).max(20) })
      .strict()
      .optional(),
    collections: z.array(storeCollectionSchema).max(20).default([]),
    monitors: z.array(storeRecordMonitorSchema).max(10).default([]),
    bundles: z.array(storeWorkflowBundleSchema).max(20).default([]),
    widgets: z.array(storeWidgetSchema).max(20).default([]),
    screens: z.array(storeScreenSchema).max(20).default([]),
    navigation: storeNavigationSchema.optional(),
    settings: z
      .object({
        defaults: z.record(z.string(), z.unknown()),
        adminOptions: z
          .array(
            z
              .object({
                key: z
                  .string()
                  .regex(/^[a-z][a-zA-Z0-9_]{0,47}$/)
                  .refine((k) => !Object.hasOwn(Object.prototype, k)),
                label: z.string().trim().min(1).max(80),
                choices: z
                  .array(
                    z
                      .object({
                        value: z.string().min(1).max(80),
                        label: z.string().trim().min(1).max(80),
                      })
                      .strict(),
                  )
                  .min(2)
                  .max(24),
              })
              .strict(),
          )
          .min(1)
          .max(20)
          .optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const storeJsonSchema = storeJsonBaseSchema.superRefine(
  validateStoreJson(false),
);

// The registry distributes ZIPs for hosts that implement additional actions.
// Workspace installation keeps the runtime schema above.
export const registryStoreJsonSchema = storeJsonBaseSchema
  .extend({ actions: z.array(registryStoreActionSchema).max(192).default([]) })
  .superRefine(validateStoreJson(true));

function isPublicMonitorAction(
  action: z.output<typeof storeHttpActionSchema>,
  connector: z.output<typeof storeConnectorSchema> | undefined,
): boolean {
  if (
    !connector ||
    connector.allowConfiguredHost ||
    connector.secretFields.length ||
    connector.allowedHosts.some((host) => host.startsWith("*.")) ||
    !action.connectionOptional ||
    action.request.method !== "GET" ||
    action.request.body !== undefined ||
    action.request.url.includes("{{") ||
    Object.entries(action.request.headers).some(
      ([key, value]) => key.toLowerCase() !== "accept" || value.includes("{{"),
    )
  )
    return false;

  try {
    assertStoreHttpUrl(action.request.url, connector.allowedHosts);
    return true;
  } catch {
    return false;
  }
}

function validateStoreJson(allowPublicHttpMonitors: boolean) {
  return (
    config: Omit<z.output<typeof storeJsonBaseSchema>, "actions"> & {
      actions: z.output<typeof registryStoreActionSchema>[];
    },
    ctx: z.RefinementCtx,
  ) => {
    const keys = new Set<string>();
    for (const [index, field] of (
      config.settings?.adminOptions ?? []
    ).entries()) {
      const choices = new Set(field.choices.map((c) => c.value));
      const initial = config.settings?.defaults[field.key];
      if (
        keys.has(field.key) ||
        choices.size !== field.choices.length ||
        typeof initial !== "string" ||
        !choices.has(initial) ||
        (field.key === "aiProvider" &&
          (choices.size !== 2 ||
            !choices.has("workspace") ||
            !choices.has("companion-runner")))
      )
        ctx.addIssue({
          code: "custom",
          path: ["settings", "adminOptions", index],
          message: "Opción administrativa o valor inicial no válido.",
        });
      keys.add(field.key);
    }
    const serverIds = new Set<string>();
    for (const [serverIndex, server] of (config.mcpServers ?? []).entries()) {
      const issue = (path: (string | number)[], message: string) =>
        ctx.addIssue({
          code: "custom",
          path: ["mcpServers", serverIndex, ...path],
          message,
        });
      if (serverIds.has(server.id)) issue(["id"], "Duplicate MCP server.");
      serverIds.add(server.id);
      const checkText = (path: (string | number)[], text: string) => {
        try {
          assertAssistantText(text, "MCP");
        } catch (error) {
          issue(
            path,
            error instanceof Error ? error.message : "Texto no válido.",
          );
        }
      };
      checkText(["label"], server.label);
      checkText(["description"], server.description);
      for (const [toolIndex, tool] of server.tools.entries()) {
        if (tool.title) checkText(["tools", toolIndex, "title"], tool.title);
        checkText(["tools", toolIndex, "description"], tool.description);
        for (const [name, property] of Object.entries(
          tool.inputSchema.properties,
        )) {
          const path = ["tools", toolIndex, "inputSchema", "properties", name];
          if (property.description)
            checkText([...path, "description"], property.description);
          const scalar = property.type === "array" ? property.items : property;
          if (property.type === "array" && scalar.description)
            checkText([...path, "items", "description"], scalar.description);
          for (const value of scalar.enum ?? [])
            if (typeof value === "string") checkText([...path, "enum"], value);
        }
      }
      for (const [toolIndex, tool] of server.tools.entries()) {
        const matches = config.actions.filter(
          (action) => action.id === tool.actionId,
        );
        const action = matches[0];
        const path = ["tools", toolIndex];
        const effect = action && pluginMcpEffect(action);
        if (matches.length !== 1 || !action || !effect) {
          issue(
            [...path, "actionId"],
            "Tools require one supported local action without a connection ID.",
          );
          continue;
        }
        if (
          action.kind === "mcp" &&
          Object.keys(tool.inputSchema.properties).some(
            (key) =>
              !["page", "perPage", ...action.inputArguments].includes(key),
          )
        )
          issue(
            [...path, "inputSchema"],
            "Search arguments must be declared by the MCP source action.",
          );
        if (tool.public && action.kind !== "simulation")
          issue(
            [...path, "public"],
            "Only a stateless simulation template can be public.",
          );
        const writes = effect === "write";
        if (tool.write !== writes)
          issue(
            [...path, "write"],
            "The write flag must match the action effect.",
          );
        if (action.kind === "record-read") {
          const input = tool.inputSchema;
          const recordId = input.properties.recordId;
          if (
            Object.keys(input.properties).length !== 1 ||
            recordId?.type !== "string" ||
            !input.required.includes("recordId")
          )
            issue(
              [...path, "inputSchema"],
              "Record reads require only a string recordId.",
            );
        }
      }
    }

    for (const [index, screen] of config.screens.entries()) {
      if (!("dayTask" in screen) || !screen.dayTask) continue;
      const task = screen.dayTask;
      const issue = (message: string) =>
        ctx.addIssue({
          code: "custom",
          path: ["screens", index, "dayTask"],
          message,
        });
      try {
        const collection = config.collections
          .map((candidate) => sanitizeStoreCollection(candidate).object)
          .find((candidate) => candidate.name === screen.object);
        const recordsScreens = config.screens.filter(
          (candidate) =>
            !("id" in candidate) &&
            candidate.object === screen.object &&
            candidate.view === "records",
        );
        if (
          !collection ||
          screen.view !== "records" ||
          recordsScreens.length !== 1
        ) {
          issue("My Day requires a declared records collection.");
          continue;
        }
        const fields = collection.config.fields;
        const title = fields[task.titleField];
        const due = fields[task.dueField];
        const completed = fields[task.completedField];
        if (
          new Set([task.titleField, task.dueField, task.completedField])
            .size !== 3 ||
          !title ||
          !["Textbox", "Textarea"].includes(title.type) ||
          !due ||
          due.type !== "DateControl" ||
          due.config?.dateTime ||
          !completed ||
          completed.type !== "Toggle" ||
          (task.completion &&
            (completed.readOnly ||
              completed.computedValue ||
              completed.config?.formula))
        )
          issue(
            "My Day fields must be distinct text, date and toggle fields; completion requires a writable toggle.",
          );
        if (task.parent) {
          const parent = task.parent;
          const parentDeclared = config.collections.some(
            (candidate) =>
              sanitizeStoreCollection(candidate).object.name ===
              parent.collection,
          );
          const parentScreen = config.screens.some(
            (candidate) =>
              !("id" in candidate) &&
              candidate.object === parent.collection &&
              candidate.view === "records",
          );
          const link = fields[parent.field];
          if (
            !parentDeclared ||
            !parentScreen ||
            link?.type !== "Dropdown" ||
            link.config?.relation !== parent.collection ||
            link.config?.multiple ||
            [task.titleField, task.dueField, task.completedField].includes(
              parent.field,
            )
          )
            issue(
              "My Day parent must be a single relation to a records collection in the same plugin.",
            );
        }
      } catch {
        issue("My Day collection metadata is invalid.");
      }
    }

    const namedScreenIds = new Set<string>();
    const namedScreenPaths = new Set<string>();
    for (const [index, screen] of config.screens.entries()) {
      if (!("id" in screen)) continue;
      if (namedScreenIds.has(screen.id))
        ctx.addIssue({
          code: "custom",
          path: ["screens", index, "id"],
          message: `Identificador de pantalla duplicado: ${screen.id}.`,
        });
      if (namedScreenPaths.has(screen.path))
        ctx.addIssue({
          code: "custom",
          path: ["screens", index, "path"],
          message: `Ruta de pantalla duplicada: ${screen.path}.`,
        });
      namedScreenIds.add(screen.id);
      namedScreenPaths.add(screen.path);
    }

    const assistantActionAliases = new Set<string>();
    for (const [index, action] of config.actions.entries()) {
      if (action.kind !== "record-read") continue;
      if (!config.screens.some((screen) => screen.object === action.object))
        ctx.addIssue({
          code: "custom",
          path: ["actions", index, "object"],
          message:
            "La lectura debe apuntar a una colección mostrada por una pantalla declarada.",
        });
      if (!action.assistantActionId) continue;
      if (
        config.actions.some(
          (candidate) => candidate.id === action.assistantActionId,
        )
      )
        ctx.addIssue({
          code: "custom",
          path: ["actions", index, "assistantActionId"],
          message:
            "El alias del asistente no puede coincidir con una acción declarada.",
        });
      if (assistantActionAliases.has(action.assistantActionId))
        ctx.addIssue({
          code: "custom",
          path: ["actions", index, "assistantActionId"],
          message: "El alias del asistente está duplicado.",
        });
      assistantActionAliases.add(action.assistantActionId);
    }
    const monitorIds = new Set<string>();
    for (const [index, monitor] of config.monitors.entries()) {
      if (monitorIds.has(monitor.id))
        ctx.addIssue({
          code: "custom",
          path: ["monitors", index, "id"],
          message: `Monitor duplicado: ${monitor.id}.`,
        });
      monitorIds.add(monitor.id);

      const action = config.actions.find(
        (candidate) => candidate.id === monitor.actionId,
      );
      const publicHttp =
        allowPublicHttpMonitors &&
        action?.kind === "http" &&
        isPublicMonitorAction(
          action,
          config.connectors.find(({ id }) => id === action.connector),
        );
      if (action?.kind !== "mcp" && !publicHttp)
        ctx.addIssue({
          code: "custom",
          path: ["monitors", index, "actionId"],
          message: allowPublicHttpMonitors
            ? "El monitor debe usar una acción MCP de solo lectura o una consulta HTTP pública."
            : "El monitor debe usar una acción MCP declarada de solo lectura.",
        });
      else if (
        action?.kind === "mcp" &&
        !action.inputArguments.includes(monitor.lookup.argument)
      )
        ctx.addIssue({
          code: "custom",
          path: ["monitors", index, "lookup", "argument"],
          message:
            "El argumento de búsqueda debe estar declarado por la acción MCP.",
        });

      const collection = config.collections.find((candidate) => {
        try {
          return (
            sanitizeStoreCollection(candidate).object.name ===
            monitor.collection
          );
        } catch {
          return false;
        }
      });
      if (!collection) {
        ctx.addIssue({
          code: "custom",
          path: ["monitors", index, "collection"],
          message:
            "La colección del monitor debe estar declarada y tener metadatos válidos.",
        });
        continue;
      }
      let fields: Set<string>;
      try {
        const sanitized = sanitizeStoreCollection(collection);
        fields = new Set(Object.keys(sanitized.object.config.fields ?? {}));
      } catch {
        ctx.addIssue({
          code: "custom",
          path: ["monitors", index, "collection"],
          message: "No se pudieron validar los campos de la colección.",
        });
        continue;
      }

      const referencedFields = [
        ["lookup", monitor.lookup.field],
        ["matchField", monitor.matchField],
        ["status.field", monitor.status.field],
        ["deadline.field", monitor.deadline.field],
        ["enabledField", monitor.enabledField],
        ["checkedAtField", monitor.checkedAtField],
        ["errorField", monitor.errorField],
        ["titleField", monitor.titleField],
        ...(monitor.pauseWhen
          ? [["pauseWhen.field", monitor.pauseWhen.field] as const]
          : []),
      ] as const;
      for (const [name, field] of referencedFields)
        if (!fields.has(field))
          ctx.addIssue({
            code: "custom",
            path: ["monitors", index, ...name.split(".")],
            message: `Campo no declarado en la colección: ${field}.`,
          });

      const writableFields = [
        monitor.status.field,
        monitor.deadline.field,
        monitor.enabledField,
        monitor.checkedAtField,
        monitor.errorField,
      ];
      const protectedFields = [
        monitor.lookup.field,
        monitor.matchField,
        monitor.titleField,
        ...(monitor.pauseWhen ? [monitor.pauseWhen.field] : []),
      ];
      if (new Set(writableFields).size !== writableFields.length)
        ctx.addIssue({
          code: "custom",
          path: ["monitors", index],
          message:
            "Los campos de estado, fecha límite y seguimiento deben ser distintos.",
        });
      for (const field of writableFields)
        if (protectedFields.includes(field))
          ctx.addIssue({
            code: "custom",
            path: ["monitors", index],
            message: `El campo actualizado por el monitor colisiona con un campo de consulta o pausa: ${field}.`,
          });
    }

    const connectorIds = new Set(config.connectors.map((c) => c.id));
    const secretsByConnector = new Map(
      config.connectors.map((c) => [c.id, new Set(c.secretFields)]),
    );
    for (const action of config.actions) {
      if (action.kind === "http" && !connectorIds.has(action.connector))
        ctx.addIssue({
          code: "custom",
          path: ["actions"],
          message: `La acción ${action.id} usa un conector no declarado.`,
        });
      if (action.kind === "http") {
        const secrets = secretsByConnector.get(action.connector) ?? new Set();
        for (const secret of secrets) {
          const marker = `{{connection.${secret}}}`;
          if (action.request.url.includes(marker))
            ctx.addIssue({
              code: "custom",
              path: ["actions"],
              message: `La acción ${action.id} expone el secreto ${secret} en la URL.`,
            });
        }
      }
      // El asistente solo expone acciones de lectura declaradas. Las
      // acciones delegadas y savia-request no admiten MCP.
      const mcp =
        action.kind === "simulation" ||
        action.kind === "http" ||
        action.kind === "record-read"
          ? action.mcp
          : undefined;
      if (
        action.kind === "http" &&
        mcp !== undefined &&
        action.request.method !== "GET"
      )
        ctx.addIssue({
          code: "custom",
          path: ["actions"],
          message: `La acción ${action.id} solo puede exponerse al asistente si es GET.`,
        });
    }
  };
}

export type StoreJson = z.infer<typeof storeJsonSchema>;
export type RegistryStoreJson = z.infer<typeof registryStoreJsonSchema>;
export type StoreSimulationAction = z.infer<typeof storeSimulationActionSchema>;
export type StoreDelegatedAction = z.infer<typeof storeDelegatedActionSchema>;
export type StoreHttpAction = z.infer<typeof storeHttpActionSchema>;
export type StoreConnector = z.infer<typeof storeConnectorSchema>;

export type StoreCollection = z.infer<typeof storeCollectionSchema>;
export type SolutionPackageObject = SolutionPackage["objects"][number];

/** Sanea una colección declarada contra el contrato del diseñador. */
export function sanitizeStoreCollection(collection: StoreCollection): {
  object: SolutionPackageObject;
  requiredFields: StoreCollection["requiredFields"];
} {
  const parsed = solutionPackageSchema.parse({
    format: "savia.solution",
    formatVersion: 1,
    id: "extension.requirements",
    version: "1.0.0",
    label: "Extension requirements",
    description: "Trusted extension collection requirement.",
    requires: [],
    objects: [collection.object],
  });
  return {
    object: parsed.objects[0],
    requiredFields: collection.requiredFields,
  };
}
export type StoreAction = z.infer<typeof storeActionSchema>;

/**
 * Quita del output cualquier propiedad cuya clave parezca secreto.
 * Es la misma convención del normalizador de cotizaciones.
 */
const SENSITIVE_KEY = /(?:api[_-]?key|authorization|password|secret|token)/i;

export function redactSecrets(
  value: unknown,
  secrets: readonly string[] = [],
): unknown {
  if (Array.isArray(value))
    return value.map((item) => redactSecrets(item, secrets));
  if (!value || typeof value !== "object") {
    if (typeof value === "string" && secrets.includes(value))
      return "[redacted]";
    return value;
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !SENSITIVE_KEY.test(key))
      .map(([key, nested]) => [key, redactSecrets(nested, secrets)]),
  );
}

/**
 * Valida la URL final de una acción http contra el allowlist del
 * conector. Deniega no-https, credenciales en URL, literales IP,
 * localhost/redes especiales y puertos distintos de 443.
 * (El reenlace DNS hacia IPs privadas no se puede resolver en el
 * Worker: se documenta como riesgo residual; mitigado con https
 * obligatorio, sin redirects y timeout.)
 */
export function assertStoreHttpUrl(
  rawUrl: string,
  allowedHosts: readonly string[],
): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("La URL de la acción no es válida.");
  }
  if (url.protocol !== "https:")
    throw new Error("La acción solo permite URLs https.");
  if (url.username || url.password)
    throw new Error("La URL no puede llevar credenciales.");
  if (url.port && url.port !== "443")
    throw new Error("La URL usa un puerto no permitido.");
  const host = url.hostname.toLowerCase();
  if (
    /^\d+\.\d+\.\d+\.\d+$/.test(host) ||
    host.includes(":") ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal" ||
    host === "metadata.google.com" ||
    host.startsWith("169.254.") ||
    host === "100.100.100.200"
  )
    throw new Error("El host de la acción no está permitido.");
  const allowed = allowedHosts.some((rule) => {
    const normalized = rule.toLowerCase();
    if (normalized.startsWith("*.")) {
      const suffix = normalized.slice(1);
      return host === normalized.slice(2) || host.endsWith(suffix);
    }
    return host === normalized;
  });
  if (!allowed) throw new Error("El host no está en la lista del conector.");
  return url;
}

function resolveTemplatePath(
  scopes: Record<string, unknown>,
  path: string,
): unknown {
  const trimmed = path.trim();
  if (trimmed === "uuid") return crypto.randomUUID();
  if (trimmed === "now") return new Date().toISOString();
  const dot = trimmed.indexOf(".");
  if (dot < 0) {
    // Variables de contexto de ejecución (tenant, principal, ...).
    const value = scopes[trimmed];
    return value !== null && value !== undefined && typeof value !== "object"
      ? value
      : undefined;
  }
  let current: unknown = scopes[trimmed.slice(0, dot)];
  if (current === undefined) return undefined;
  for (const segment of trimmed.slice(dot + 1).split(".")) {
    if (!current || typeof current !== "object" || Array.isArray(current))
      return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current ?? undefined;
}

const TEMPLATE_EXPRESSION = /\{\{\s*([^{}]+?)\s*\}\}/g;
const TEMPLATE_WHOLE = /^\{\{\s*([^{}]+?)\s*\}\}$/;

/** Rellena una plantilla con scopes (`input`, `connection`, contexto). */
export function renderTemplate(
  template: unknown,
  scopes: Record<string, unknown>,
): unknown {
  if (Array.isArray(template))
    return template.map((item) => renderTemplate(item, scopes));
  if (template && typeof template === "object")
    return Object.fromEntries(
      Object.entries(template as Record<string, unknown>).map(
        ([key, value]) => [key, renderTemplate(value, scopes)],
      ),
    );
  if (typeof template !== "string") return template;
  const whole = TEMPLATE_WHOLE.exec(template);
  if (whole) {
    const resolved = resolveTemplatePath(scopes, whole[1]);
    return resolved === undefined ? null : resolved;
  }
  return template.replace(TEMPLATE_EXPRESSION, (_, expression: string) => {
    const resolved = resolveTemplatePath(scopes, expression);
    if (resolved === undefined) return "";
    return typeof resolved === "string" ? resolved : JSON.stringify(resolved);
  });
}

/** Rellena una plantilla de simulación con el `input` de la acción. */
export function renderSimulationOutput(
  template: unknown,
  input: Record<string, unknown>,
): unknown {
  return renderTemplate(template, { input });
}
