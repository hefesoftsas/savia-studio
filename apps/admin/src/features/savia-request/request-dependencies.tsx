import { workflowHref } from "../savia-flows/native-link";
import { useEffect, useState } from "react";
import type { ApiClient } from "@/api/api-client";
import { Button } from "@/components/ui/button";
type Report = {
  workflows: { id: string; name: string; draft: boolean; published: boolean }[];
  forms: string[];
  connectors: {
    id: string;
    name: string;
    versionId: string;
    employees: string[];
    buttons: { name: string; collection: string; apps: string[] }[];
  }[];
  truncated: boolean;
};
export function RequestDependencies({
  automatic = false,
  client,
  flowId,
  tenant,
}: {
  automatic?: boolean;
  client: ApiClient;
  flowId: string;
  tenant: string;
}) {
  const [report, setReport] = useState<Report>();
  const [status, setStatus] = useState("");
  async function load() {
    setReport(undefined);
    setStatus("Consultando…");
    try {
      const result = await client.get<Report>(
        "/v1/savia-request/api/connectors/dependencies/" +
          encodeURIComponent(flowId) +
          "?tenant=" +
          encodeURIComponent(tenant),
      );
      if (
        ![result.workflows, result.connectors, result.forms].every(
          Array.isArray,
        )
      )
        throw Error();
      setReport(result);
      setStatus("");
    } catch {
      setStatus(
        "No se pudieron consultar las dependencias. Verifica tus permisos de administración.",
      );
    }
  }
  useEffect(() => {
    if (automatic) void load();
  }, [automatic, client, tenant, flowId]);
  return (
    <section className="grid gap-2 rounded-md border p-3 text-sm">
      <div>
        <Button
          type="button"
          variant="outline"
          disabled={status === "Consultando…"}
          onClick={load}
        >
          Ver dependencias de esta solicitud
        </Button>
      </div>
      {status && <p role="status">{status}</p>}
      {report && (
        <>
          <h3 className="font-medium">Workflows ({report.workflows.length})</h3>
          {report.workflows.map((w) => (
            <a
              className="underline"
              key={w.id}
              href={workflowHref(tenant, w.id)}
            >
              {w.name} ·{" "}
              {[w.draft && "borrador", w.published && "publicado"]
                .filter(Boolean)
                .join(" y ")}
            </a>
          ))}
          <p>
            Formularios ({report.forms.length}) ·{" "}
            {report.forms.join(", ") || "Ninguno"}
          </p>
          <h3 className="font-medium">
            Conectores ({report.connectors.length})
          </h3>
          {report.connectors.map((c) => (
            <div key={c.id}>
              {c.name} · Versión {c.versionId}
              <p>
                Empleados autorizados · {c.employees.join(", ") || "Ninguno"}
              </p>
              {c.buttons.map((b, i) => (
                <p key={i}>
                  Botón compartido · {b.collection} / {b.name} ·{" "}
                  {b.apps.join(", ") || "Todas las aplicaciones"}
                </p>
              ))}
            </div>
          ))}
          {report.truncated && (
            <p role="alert">
              Resultado parcial. Se revisaron hasta 200 candidatos por
              categoría.
            </p>
          )}
        </>
      )}
    </section>
  );
}
