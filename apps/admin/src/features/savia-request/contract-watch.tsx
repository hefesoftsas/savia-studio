import { useEffect, useState } from "react";
import type { ApiClient } from "@/api/api-client";
import type { SaviaRequestApi } from "./savia-request-api";
import { RequestDependencies } from "./request-dependencies";
type Schema = {
  type?: string;
  properties?: Record<string, Schema>;
  items?: Schema;
  contentSchema?: Schema;
  required?: string[];
};
type Document = {
  paths?: Record<string, { post?: { operationId?: string } }>;
  components?: { schemas?: Record<string, Schema> };
};
type Types = Map<string, string>;
function recordSchema(schema: Schema, path: string, out: Types, depth = 0) {
  if (depth > 32 || out.size > 4000) throw Error();
  out.set(path, schema.type ?? "unknown");
  for (const [key, field] of Object.entries(schema.properties ?? {})) {
    const name = path + "/" + key.replaceAll("~", "~0").replaceAll("/", "~1");
    recordSchema(field, name, out, depth + 1);
    if (schema.required?.includes(key))
      out.set(name, out.get(name) + " (requerido)");
  }
  if (schema.items) recordSchema(schema.items, path + "[]", out, depth + 1);
  if (schema.contentSchema)
    recordSchema(schema.contentSchema, path + "#json", out, depth + 1);
}
function infer(value: unknown): Schema {
  if (value === null) return { type: "null" };
  if (Array.isArray(value))
    return { type: "array", items: value.length ? infer(value[0]) : {} };
  if (typeof value === "object")
    return {
      type: "object",
      properties: Object.fromEntries(
        Object.entries(value).map(([k, v]) => [k, infer(v)]),
      ),
    };
  return { type: typeof value };
}
export function inputTypes(input: Record<string, string>) {
  const fields: Record<string, Schema> = Object.create(null);
  for (const [key, value] of Object.entries(input)) {
    const schema: Schema = { type: "string" };
    if (key.endsWith("_request_body"))
      try {
        schema.contentSchema = infer(JSON.parse(value));
      } catch {
        /* A plain string is valid here. */
      }
    fields[key] = schema;
  }
  const types: Types = new Map();
  recordSchema({ type: "object", properties: fields }, "input", types);
  return types;
}
export function compareSchema(before: Types, after: Types) {
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter((k) => before.get(k) !== after.get(k))
    .map((path) => ({ path, from: before.get(path), to: after.get(path) }));
}
export function ContractWatch({
  client,
  api,
  flowId,
  tenant,
}: {
  client: ApiClient;
  api: SaviaRequestApi;
  flowId: string;
  tenant: string;
}) {
  const [state, setState] = useState<{
    changes: ReturnType<typeof compareSchema>;
    version?: string;
    error?: boolean;
  }>();
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    let baseline: Types | undefined,
      version: string | undefined,
      pending = false;
    async function check() {
      if (pending || signal.aborted) return;
      pending = true;
      try {
        const doc = await client.get<Document>(
          "/v1/savia-request/api/openapi.json?tenant=" +
            encodeURIComponent(tenant),
          { signal },
        );
        if (signal.aborted) return;
        if (!doc?.paths || !doc.components?.schemas) throw Error();
        const current: Types = new Map();
        const op = doc.paths["/api/flows/" + flowId + "/runs"]?.post;
        const schema = doc.components.schemas["Input_" + flowId];
        if (op?.operationId === "execute_" + flowId && schema)
          recordSchema(schema, "input", current);
        else current.set("Operación", "no disponible");
        if (!baseline) {
          const saved = await api.readFlow(flowId);
          if (signal.aborted) return;
          version = [...saved.versions].sort((a, b) =>
            b.created_at.localeCompare(a.created_at),
          )[0]?.id;
          baseline = version
            ? inputTypes((await api.readVersion(flowId, version)).input)
            : current;
        }
        if (!signal.aborted)
          setState({ changes: compareSchema(baseline, current), version });
      } catch {
        if (!signal.aborted) setState({ changes: [], error: true });
      } finally {
        pending = false;
      }
    }
    void check();
    const timer = setInterval(() => {
      if (!document.hidden) void check();
    }, 60000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [api, client, flowId, tenant]);
  return (
    <section className="space-y-3 text-sm">
      <div className="grid gap-2 rounded-lg border p-3">
        <h3 className="font-medium">Contrato OpenAPI de la solicitud</h3>
        {!state ? (
          "Comprobando contrato…"
        ) : state.error ? (
          "No se pudo comprobar el contrato. Se reintentará en un minuto."
        ) : (
          <>
            <p className="text-muted-foreground">
              Cada minuto se comparan las entradas guardadas con{" "}
              {state.version
                ? "la versión " + state.version.slice(0, 8)
                : "el contrato al abrir esta vista"}
              .
            </p>
            {state.changes.length ? (
              <>
                <p role="alert">Cambios de contrato · {state.changes.length}</p>
                <ul className="max-h-52 divide-y overflow-auto">
                  {state.changes.map(({ path, from, to }) => (
                    <li
                      key={path}
                      className="flex flex-wrap justify-between gap-1 py-1"
                    >
                      <code className="break-all">{path}</code>
                      <span>
                        {from ?? "Nueva"} → {to ?? "Eliminada"}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p>Sin cambios de estructura.</p>
            )}
          </>
        )}
      </div>
      <RequestDependencies
        client={client}
        tenant={tenant}
        flowId={flowId}
        automatic={!!state?.changes.length}
      />
    </section>
  );
}
