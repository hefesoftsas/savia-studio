import type { PageSummary } from "@savia/studio-shared/pages";
import type { paths } from "../api/generated/openapi";
import { isJsonMediaType, responseMediaType } from "../api/response-media-type";
import { getSessionGeneration } from "./session-generation";

type WorkspaceOptions =
  paths["/v1/workspace-options"]["get"]["responses"][200]["content"]["application/json"]["data"];

function isVersionMap(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((version) => typeof version === "string")
  );
}

export function initialOfficeRead(apiUrl: string) {
  return availabilityRead(
    apiUrl,
    "#/office-suite",
    "/v1/office-settings",
    (value) => {
      const enabled = (value as { enabled?: unknown } | null)?.enabled;
      return typeof enabled === "boolean" ? enabled : undefined;
    },
  );
}

export function initialPagesRead(apiUrl: string) {
  const options = availabilityRead(
    apiUrl,
    "#/pages",
    "/v1/workspace-options",
    (value): WorkspaceOptions | undefined => {
      const data = value as Partial<WorkspaceOptions> | null;
      if (
        typeof data?.pages !== "boolean" ||
        typeof data["companion-recordings"] !== "boolean" ||
        (data["my-day"] !== undefined && typeof data["my-day"] !== "boolean") ||
        (data.moduleVersions !== undefined &&
          !isVersionMap(data.moduleVersions)) ||
        (data.bookingModuleVersions !== undefined &&
          !isVersionMap(data.bookingModuleVersions)) ||
        !Array.isArray(data.bookingTenantIds) ||
        !data.bookingTenantIds.every((id) => Number.isSafeInteger(id) && id > 0)
      )
        return;
      return {
        pages: data.pages,
        "my-day": data["my-day"],
        moduleVersions: data.moduleVersions,
        bookingModuleVersions: data.bookingModuleVersions,
        "companion-recordings": data["companion-recordings"],
        bookingTenantIds: data.bookingTenantIds,
      };
    },
  );
  if (!options) return;
  const index = availabilityRead(
    apiUrl,
    "#/pages",
    "/v1/pages?q=",
    (data): PageSummary[] | undefined => {
      if (
        !Array.isArray(data) ||
        data.length > 200 ||
        !data.every(
          (page) =>
            typeof page?.id === "string" &&
            typeof page.title === "string" &&
            typeof page.rootId === "string" &&
            (typeof page.parentId === "string" || page.parentId === null) &&
            typeof page.ownerId === "string" &&
            typeof page.updatedAt === "string" &&
            typeof page.isShared === "boolean" &&
            Number.isInteger(page.version) &&
            ["owner", "reader", "editor"].includes(page.role) &&
            ["page", "folder"].includes(page.kind) &&
            !("content" in page),
        )
      )
        return;
      return data;
    },
  );
  return {
    async start(
      fetcher: typeof fetch,
      token: string,
      member?: Promise<boolean>,
    ) {
      const enabled = await options.start(fetcher, token);
      if (enabled?.pages && (await member)) await index?.start(fetcher, token);
    },
    take(): (WorkspaceOptions & { initialIndex?: PageSummary[] }) | undefined {
      const data = options.take();
      const initialIndex = index?.take();
      if (!data) return;
      return initialIndex ? { ...data, initialIndex } : data;
    },
  };
}

// Exact current-host routes only. Never read individual documents here.
function availabilityRead<T>(
  apiUrl: string,
  hash: string,
  path: string,
  parse: (value: unknown) => T | undefined,
) {
  if (typeof window === "undefined") return;
  const url = window.location.href;
  if (window.location.hash !== hash) return;
  const params = new URL(url).searchParams;
  if (
    ["code", "state", "error", "resume-share", "tenantId"].some((key) =>
      params.has(key),
    )
  )
    return;
  const startedAt = Date.now();
  const current = () =>
    window.location.href === url &&
    window.location.pathname === "/" &&
    navigator.onLine !== false &&
    !(navigator as Navigator & { connection?: { saveData?: boolean } })
      .connection?.saveData;
  if (
    !current() ||
    new URL(apiUrl, window.location.origin).origin !== window.location.origin
  )
    return;
  const generation = getSessionGeneration();
  const scope = new AbortController();
  let result: T | undefined;
  const expire = () => {
    result = undefined;
    scope.abort();
  };
  const timeout = setTimeout(expire, 5000);
  scope.signal.addEventListener("abort", () => clearTimeout(timeout), {
    once: true,
  });
  for (const name of [
    "hashchange",
    "pagehide",
    "savia:office-settings-changed",
    "savia:active-tenant-changed",
    "savia:identity-changed",
    "savia:principal-changed",
    "savia:session-cleared",
  ])
    window.addEventListener(name, expire, { signal: scope.signal });
  const valid = () => {
    const age = Date.now() - startedAt;
    return (
      age >= 0 &&
      age < 5000 &&
      !scope.signal.aborted &&
      generation === getSessionGeneration() &&
      current()
    );
  };
  return {
    async start(fetcher: typeof fetch, token: string) {
      if (!valid()) return;
      try {
        const response = await fetcher(new URL(path, url).href, {
          method: "GET",
          credentials: "include",
          cache: "no-store",
          redirect: "error",
          signal: scope.signal,
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${token}`,
          },
        });
        if (
          response.status !== 200 ||
          !isJsonMediaType(responseMediaType(response))
        )
          return;
        const body = (await response.json()) as { data?: unknown };
        if (valid()) result = parse(body?.data);
        return result;
      } catch {
        // The normal provider owns retries and error display.
      }
    },
    take() {
      const value = valid() ? result : undefined;
      expire();
      return value;
    },
  };
}
