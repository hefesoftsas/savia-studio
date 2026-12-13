import { useState } from "react";
import type { ApiClient } from "@/api/api-client";
import type { RequestRunDetail, RequestTrace } from "./types";
import { labels } from "./integration-display";
export function RunTrace({
  client,
  tenant,
  flow,
  id,
  label,
}: {
  client: ApiClient;
  tenant: string;
  flow: string;
  id: string;
  label: string;
}) {
  const [steps, setSteps] =
    useState<
      Pick<RequestTrace, "name" | "durationMs" | "status" | "httpStatus">[]
    >();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function inspect() {
    if (busy || steps) return;
    setBusy(true);
    setError(false);
    try {
      const { run } = await client.get<RequestRunDetail>(
        "/v1/savia-request/api/flows/" +
          encodeURIComponent(flow) +
          "/runs/" +
          encodeURIComponent(id) +
          "?tenant=" +
          encodeURIComponent(tenant),
      );
      if (run.flowId !== flow || run.id !== id) throw Error();
      setSteps(
        run.steps.map(({ name, durationMs, status, httpStatus }) => ({
          name,
          durationMs,
          status,
          httpStatus,
        })),
      );
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open) void inspect();
      }}
    >
      <summary className="cursor-pointer">Ver pasos · {label}</summary>
      {busy && "Cargando…"}
      {error && "Detalle no disponible."}
      {steps?.length === 0 && "Sin pasos registrados."}
      {steps?.map((step, i) => (
        <p key={i}>
          {step.name} · {labels[step.status] ?? step.status}{" "}
          {step.httpStatus && "· HTTP " + step.httpStatus} · {step.durationMs}{" "}
          ms
        </p>
      ))}
    </details>
  );
}
