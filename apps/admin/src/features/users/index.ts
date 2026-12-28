import type { ResourceProps } from "ra-core";
import { preloadablePage } from "@/preloadable-page";
import { RouteLoading } from "@/components/admin/route-loading";
import { ShieldCheck } from "lucide-react";

const loadUserPages = () => import("./user-pages");

export const UserListPage = preloadablePage(async () => ({
  default: (await loadUserPages()).UserList,
}));

export const users: ResourceProps = {
  name: "users",
  options: { label: "Usuarios" },
  recordRepresentation: "displayName",
  icon: ShieldCheck,
  list: UserListPage.withLoading(RouteLoading),
  create: preloadablePage(async () => ({
    default: (await loadUserPages()).UserCreate,
  })).withLoading(RouteLoading),
  edit: preloadablePage(async () => ({
    default: (await loadUserPages()).UserEdit,
  })).withLoading(RouteLoading),
  show: preloadablePage(async () => ({
    default: (await loadUserPages()).UserShow,
  })).withLoading(RouteLoading),
};
