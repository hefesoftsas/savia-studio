import type { ResourceProps } from "ra-core";
import { lazy } from "react";
import { Building2 } from "lucide-react";

const loadTenantPages = () => import("./tenant-pages");

export const tenants: ResourceProps = {
  name: "tenants",
  options: { label: "Tenants" },
  icon: Building2,
  recordRepresentation: "name",
  list: lazy(async () => ({ default: (await loadTenantPages()).TenantList })),
  create: lazy(async () => ({
    default: (await loadTenantPages()).TenantCreate,
  })),
  edit: lazy(async () => ({ default: (await loadTenantPages()).TenantEdit })),
};
