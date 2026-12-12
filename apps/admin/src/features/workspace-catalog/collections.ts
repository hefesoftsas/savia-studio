import type { ApiClient } from "@/api/api-client";
import { fetchTenantWorkspaces } from "@/api/tenant-workspaces-client";
import { studioCollectionCount } from "@/features/workspace-catalog/metadata";
import {
  readWidgetObjects,
  type CatalogReadOptions,
  type ObjectsResponse,
} from "./catalog-read";

export type WidgetTenant = {
  id: string;
  tenantId: number;
  label: string;
  kind: "platform" | "tenant";
  apiBasePath: string;
};

export type WidgetCollection = {
  apiBasePath: string;
  name: string;
  label: string;
  count?: number;
};

export function isVisibleObject(row: ObjectsResponse["data"][number]): boolean {
  if (typeof row.name !== "string" || !row.name) return false;
  if (row.hidden === true) return false;
  if (row.config?.studio?.screen?.hidden === true) return false;
  if (row.config?.studio?.requestPage) return false;
  return true;
}

export function objectLabel(row: ObjectsResponse["data"][number]): string {
  return typeof row.label === "string" && row.label
    ? row.label
    : String(row.name);
}

export function normalizeCollections(
  apiBasePath: string,
  response: ObjectsResponse,
): WidgetCollection[] {
  return response.data
    .filter(isVisibleObject)
    .map((row) => {
      const count = studioCollectionCount(row.config?.studio, row.count);
      return {
        apiBasePath,
        name: String(row.name),
        label: objectLabel(row),
        ...(count !== undefined ? { count } : {}),
      };
    })
    .sort((left, right) => left.label.localeCompare(right.label, "es"));
}

export async function listWidgetTenants(
  apiClient: ApiClient,
): Promise<WidgetTenant[]> {
  return await fetchTenantWorkspaces(apiClient);
}

export async function listWidgetCollections(
  apiClient: ApiClient,
  apiBasePath: string,
  options?: CatalogReadOptions,
): Promise<WidgetCollection[]> {
  const response = await readWidgetObjects(apiClient, apiBasePath, options);
  return normalizeCollections(apiBasePath, response);
}
