import type { ResourceProps } from "ra-core";
import { preloadablePage } from "@/preloadable-page";
import { RouteLoading } from "@/components/admin/route-loading";
import { Building2 } from "lucide-react";

const loadTenantPages = () => import("./tenant-pages");

export const TenantListPage = preloadablePage(async () => ({
  default: (await loadTenantPages()).TenantList,
}));

export const tenants: ResourceProps = {
  name: "tenants",
  options: { label: "Tenants" },
  icon: Building2,
  recordRepresentation: "name",
  list: TenantListPage.withLoading(RouteLoading),
  create: preloadablePage(async () => ({
    default: (await loadTenantPages()).TenantCreate,
  })).withLoading(RouteLoading),
  edit: preloadablePage(async () => ({
    default: (await loadTenantPages()).TenantEdit,
  })).withLoading(RouteLoading),
};
