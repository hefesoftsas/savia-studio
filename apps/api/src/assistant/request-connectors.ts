import { z } from "@hono/zod-openapi";
import { findPrincipal, loadActor } from "../auth/identity-repository";
import {
  connectorHeaders,
  type SaviaRequestService,
} from "../routes/savia-request";
import type { VirtualEmployeesRepository } from "./virtual-employees";
const id = z.string().regex(/^[a-z0-9-]{1,80}$/);
export const connectorInput = z
  .object({
    connectorId: id,
    flowId: id,
    revision: z.string().uuid(),
    mode: z.enum(["mock", "live"]),
    input: z.record(z.string().max(128), z.string().max(10000)),
  })
  .strict();
type Published = {
  id: string;
  revision: string;
  allowLive: boolean;
  actions: { flowId: string; inputs: string[] }[];
};
export function employeeConnectors(
  db: D1Database,
  service: SaviaRequestService,
  employees: VirtualEmployeesRepository,
  principalId: string,
  tenantId: number,
  employeeId: string,
) {
  async function send(path: string, body?: unknown) {
    const startedAt = Date.now();
    const [principal, employee, tenant] = await Promise.all([
      findPrincipal(db, principalId),
      employees.getById(employeeId, tenantId),
      db
        .prepare(
          "SELECT id FROM tenants WHERE id=? AND kind='commercial' AND is_active=1 AND purge_token IS NULL",
        )
        .bind(tenantId)
        .first(),
    ]);
    if (
      !tenant ||
      !principal?.isActive ||
      !employee ||
      employee.status !== "active" ||
      employee.agencyId !== tenantId ||
      !employee.allowedCollections.length
    )
      throw new Error("Access denied");
    const actor = await loadActor(db, principal);
    if (
      !actor.globalRoles.includes("platform_admin") &&
      !actor.memberships.some(
        (m) => m.isActive && (m.tenantId ?? m.agencyId) === tenantId,
      )
    )
      throw new Error("Access denied");
    const headers = connectorHeaders(actor, "tenant:" + tenantId, startedAt);
    headers.set("x-savia-employee", employee.id);
    const response = await service.fetch(
      new Request("https://savia-request.internal/api/connectors" + path, {
        headers,
        method: body ? "POST" : "GET",
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
    if (!response.ok) throw new Error("Connector unavailable");
    return response.json();
  }
  const list = async () => (await send("")) as Published[];
  return {
    list,
    async validate(input: unknown) {
      const parsed = connectorInput.parse(input);
      const connector = (await list()).find(
        (c) => c.id === parsed.connectorId && c.revision === parsed.revision,
      );
      const action = connector?.actions.find((a) => a.flowId === parsed.flowId);
      if (
        !action ||
        (!connector?.allowLive && parsed.mode === "live") ||
        Object.keys(parsed.input).some(
          (key) =>
            !action.inputs.includes(key) ||
            /password|secret|authorization|token|api[_-]?key|cookie/i.test(key),
        )
      )
        throw new Error("Invalid action");
      return parsed;
    },
    async run(payload: unknown) {
      const { connectorId, flowId, ...body } = connectorInput.parse(payload);
      const run = (await send(
        "/" + connectorId + "/actions/" + flowId,
        body,
      )) as { id: string; status: string; mode: string };
      if (run.status !== "success") throw new Error("Execution failed");
      return {
        runId: run.id,
        status: run.status,
        mode: run.mode,
        connectorId,
        flowId,
      };
    },
  };
}
