import { getSessionGeneration } from "@/auth/session-scope";
import type { ApiClient } from "@/api/api-client";
import type {
  BundleStatus,
  BundleSyncInput,
  BundleSyncResult,
  FlowSummary,
  RequestFlow,
  RequestRun,
  RequestRunDetail,
  RequestVariable,
} from "./types";
import type { SecretsFile } from "./secrets-transfer";

export type SecretsImportResult = {
  flowId: string;
  applied: number;
  skipped: number;
  status: "updated" | "unchanged" | "unknown" | "error";
};

export type RequestConnection = {
  id: string;
  name: string;
  allowedHosts: string[];
  headerNames: string[];
  configured: true;
  updatedAt: string;
  expiresAt: string | null;
  environment: "base" | "development" | "test" | "production";
};
export type RequestConnectionEnvironment = RequestConnection["environment"];

const apiRoot = "/v1/savia-request/api";

// Suggestions describe the installed template. They are never part of a saved flow.
function flowForSave({
  missingTemplateVariables: _suggestions,
  ...flow
}: RequestFlow) {
  return { ...flow, variables: [] };
}

export type SaviaRequestScope = { tenant?: string };

function scoped(path: string, scope?: SaviaRequestScope): string {
  if (!scope?.tenant) return path;
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}tenant=${encodeURIComponent(scope.tenant)}`;
}

export function createSaviaRequestApi(
  apiClient: ApiClient,
  scope?: SaviaRequestScope,
) {
  const writes = new Map<string, Promise<unknown>>();
  return {
    readPrivate: async <T>(key: string) =>
      (
        await apiClient.request<{ value: T | null }>(
          scoped(`${apiRoot}/workspace/${encodeURIComponent(key)}`, scope),
          { method: "GET" },
        )
      )?.value,
    writePrivate: async (key: string, value: unknown) => {
      const session = getSessionGeneration();
      const body = JSON.stringify(value);
      const previous = writes.get(key);
      const write = async () => {
        if (session !== getSessionGeneration())
          throw new Error("La sesión cambió.");
        return apiClient.request(
          scoped(`${apiRoot}/workspace/${encodeURIComponent(key)}`, scope),
          {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body,
          },
        );
      };
      const pending = previous ? previous.then(write, write) : write();
      writes.set(key, pending);
      try {
        return await pending;
      } finally {
        if (writes.get(key) === pending) writes.delete(key);
      }
    },
    authorize: (
      id: string,
      stepId: string,
      action: "begin" | "finish" | "disconnect",
      environment?: RequestRun["environment"],
      callback?: string,
    ) =>
      apiClient.post<{ url?: string; ok?: boolean }>(
        scoped(`${apiRoot}/flows/${encodeURIComponent(id)}/oauth`, scope),
        { stepId, action, environment, callback },
      ),
    listManualWorkflows: async (cursor?: string) => {
      const tenant = scope?.tenant?.match(/^tenant:([1-9]\d*)$/)?.[1];
      if (!tenant) throw Error("Selecciona una organización.");
      const result = await apiClient.get<{
        data: {
          id: string;
          name: string;
          enabled: number;
          published_version: string | null;
          published_trigger?: { type: string; collection?: string } | null;
        }[];
        nextCursor?: string | null;
      }>(
        `/v1/studio/${tenant}/api/workflows` +
          (cursor ? "?cursor=" + encodeURIComponent(cursor) : ""),
      );
      return {
        items: result.data.flatMap((w) =>
          w.enabled &&
          w.published_version &&
          w.published_trigger?.type === "manual" &&
          !w.published_trigger.collection
            ? [{ id: w.id, name: w.name, version: w.published_version }]
            : [],
        ),
        cursor: result.nextCursor,
      };
    },
    startWorkflow: async (
      id: string,
      run: RequestRun,
      expectedVersion?: string,
    ) => {
      const tenant = scope?.tenant?.match(/^tenant:([1-9]\d*)$/)?.[1];
      if (!tenant || !/^[\w-]{1,120}$/.test(id))
        throw new Error("Selecciona un tenant y un workflow válido.");
      return apiClient.post<{ data: { id: string } }>(
        `/v1/studio/${tenant}/api/workflows/${id}/start`,
        {
          key: "request-" + run.id,
          ...(expectedVersion ? { expectedVersion } : {}),
          data: {
            flowId: run.flowId,
            runId: run.id,
            mode: run.mode,
            status: run.status,
            environment: run.environment ?? "base",
          },
        },
      );
    },
    listFlows: () =>
      apiClient.get<FlowSummary[]>(scoped(`${apiRoot}/flows`, scope)),
    listConnections: (environment: RequestConnectionEnvironment = "base") =>
      apiClient.get<RequestConnection[]>(
        scoped(`${apiRoot}/connections?environment=${environment}`, scope),
      ),
    saveConnection: (
      id: string,
      value: {
        name: string;
        allowedHosts: string[];
        headers?: Record<string, string>;
        removeHeaders?: string[];
        environment?: RequestConnectionEnvironment;
        expiresAt?: string | null;
      },
    ) =>
      apiClient.request<RequestConnection>(
        scoped(`${apiRoot}/connections/${encodeURIComponent(id)}`, scope),
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(value),
        },
      ),
    deleteConnection: (
      id: string,
      environment: RequestConnectionEnvironment = "base",
    ) =>
      apiClient.request<{ ok: true }>(
        scoped(
          `${apiRoot}/connections/${encodeURIComponent(id)}?environment=${environment}`,
          scope,
        ),
        {
          method: "DELETE",
          body: "{}",
          headers: { "content-type": "application/json" },
        },
      ),
    checkConnection: (
      id: string,
      environment: RequestConnectionEnvironment,
      url: string,
    ) =>
      apiClient.post<{
        ok: true;
        host: string;
        headerNames: string[];
        sentRequest: false;
        expiresAt: string | null;
      }>(
        scoped(`${apiRoot}/connections/${encodeURIComponent(id)}/check`, scope),
        { environment, url },
      ),
    openFlows: () =>
      apiClient.get<
        FlowSummary[] | { flows: FlowSummary[]; first: RequestFlow | null }
      >(scoped(`${apiRoot}/flows?include=first`, scope)),
    listFolders: () =>
      apiClient.get<string[]>(scoped(`${apiRoot}/folders`, scope)),
    readFlow: (id: string, signal?: AbortSignal) => {
      const path = scoped(`${apiRoot}/flows/${id}`, scope);
      return signal
        ? apiClient.get<RequestFlow>(path, { signal })
        : apiClient.get<RequestFlow>(path);
    },
    saveFlow: (flow: RequestFlow) =>
      apiClient.put<{ ok: true }>(
        scoped(`${apiRoot}/flows/${flow.id}`, scope),
        flowForSave(flow),
      ),
    saveVariables: (
      id: string,
      variables: RequestVariable[],
      flow?: RequestFlow,
    ) => {
      const rows = variables.map(
        ({ draft: _draft, inheritedSecret: _inherited, ...variable }) =>
          variable,
      );
      return apiClient.put<{ ok: true; variables?: RequestVariable[] }>(
        scoped(`${apiRoot}/flows/${id}/variables`, scope),
        flow ? { flow: flowForSave(flow), variables: rows } : rows,
      );
    },
    resetVariable: (id: string, key: string) =>
      apiClient.request<{ ok: true; reverted: boolean }>(
        scoped(
          `${apiRoot}/flows/${id}/variables/${encodeURIComponent(key)}?requirePlatformDefault=true`,
          scope,
        ),
        {
          method: "DELETE",
          body: "{}",
          headers: { "Content-Type": "application/json" },
        },
      ),
    resetFlow: (id: string) =>
      apiClient.post<{ ok: true; reverted: boolean }>(
        scoped(
          `${apiRoot}/flows/${id}/reset?requirePlatformDefault=true`,
          scope,
        ),
      ),
    revealVariable: (id: string, key: string) =>
      apiClient.post<{ value: string }>(
        scoped(`${apiRoot}/flows/${id}/variables/reveal`, scope),
        {
          key,
        },
      ),
    createFolder: (path: string) =>
      apiClient.post<{ path: string }>(scoped(`${apiRoot}/folders`, scope), {
        path,
      }),
    removeFolder: (path: string) =>
      apiClient.request<{ ok: true }>(scoped(`${apiRoot}/folders`, scope), {
        method: "DELETE",
        body: JSON.stringify({ path }),
        headers: { "Content-Type": "application/json" },
      }),
    duplicateFlow: (id: string) =>
      apiClient.post<{ id: string; name: string }>(
        scoped(`${apiRoot}/flows/${id}/duplicate`, scope),
      ),
    removeFlow: (id: string) =>
      apiClient.delete(scoped(`${apiRoot}/flows/${id}`, scope), {
        body: "{}",
        headers: { "Content-Type": "application/json" },
      }),
    scenario: (
      id: string,
      debugThrough: number,
      input: Record<string, string>,
      scenario: {
        stepId: string;
        status: number | "timeout" | "baseline";
        delayMs: number;
        json?: string;
      },
      signal: AbortSignal,
    ) =>
      apiClient.post<{
        status: string;
        steps: {
          stepId: string;
          scenarioApplied?: boolean;
          status: string;
          durationMs: number;
          httpStatus?: number;
        }[];
      }>(
        scoped(`${apiRoot}/flows/${id}/runs`, scope),
        { mode: "mock", environment: "test", input, debugThrough, scenario },
        { signal },
      ),
    debug: (
      id: string,
      debugThrough: number,
      input: Record<string, string>,
      environment: RequestRun["environment"],
      signal: AbortSignal,
      inspectMock?: boolean,
    ) =>
      apiClient.post<{
        status: string;
        complete?: boolean;
        steps: Pick<
          RequestRun["steps"][number],
          | "stepId"
          | "status"
          | "durationMs"
          | "httpStatus"
          | "usedVariables"
          | "producedVariables"
          | "inspectedVariables"
          | "publicMockValues"
        >[];
      }>(
        scoped(`${apiRoot}/flows/${id}/runs`, scope),
        {
          mode: "mock",
          debugThrough,
          input,
          environment,
          ...(inspectMock ? { inspectMock: true } : {}),
        },
        { signal },
      ),
    run: (
      id: string,
      mode: "mock" | "live",
      input: Record<string, string>,
      options?: {
        environment?: RequestRun["environment"];
        signal?: AbortSignal;
      },
    ) =>
      apiClient.post<RequestRun>(
        scoped(`${apiRoot}/flows/${id}/runs`, scope),
        {
          mode,
          input,
          ...(options?.environment ? { environment: options.environment } : {}),
        },
        { signal: options?.signal },
      ),
    listRuns: (id: string, offset = 0) =>
      apiClient.get<RequestRun[]>(
        scoped(
          `${apiRoot}/flows/${id}/runs` + (offset ? "?offset=" + offset : ""),
          scope,
        ),
      ),
    readRun: (id: string, runId: string) =>
      apiClient.get<RequestRunDetail>(
        scoped(`${apiRoot}/flows/${id}/runs/${runId}`, scope),
      ),
    readVersion: (id: string, versionId: string) =>
      apiClient.get<RequestFlow>(
        scoped(`${apiRoot}/flows/${id}/versions/${versionId}`, scope),
      ),
    publish: (id: string) =>
      apiClient.post<{ id: string }>(
        scoped(`${apiRoot}/flows/${id}/publish`, scope),
      ),
    exportSecrets: () =>
      apiClient.get<SecretsFile>(scoped(`${apiRoot}/variables/export`, scope)),
    importSecrets: (file: SecretsFile) =>
      apiClient.post<{ results: SecretsImportResult[] }>(
        scoped(`${apiRoot}/variables/import`, scope),
        file,
      ),
    bundleStatus: () =>
      apiClient.get<BundleStatus>(
        scoped(`${apiRoot}/bundles/example-request-bundle/status`, scope),
      ),
    syncBundle: (input: BundleSyncInput = {}) =>
      apiClient.post<BundleSyncResult>(
        scoped(`${apiRoot}/bundles/example-request-bundle/sync`, scope),
        input,
      ),
  };
}

export type SaviaRequestApi = ReturnType<typeof createSaviaRequestApi>;
