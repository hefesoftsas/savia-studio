import type { ResourceProps } from "ra-core";
import { lazy } from "react";
import { ShieldCheck } from "lucide-react";

const loadUserPages = () => import("./user-pages");

export const users: ResourceProps = {
  name: "users",
  options: { label: "Usuarios" },
  recordRepresentation: "displayName",
  icon: ShieldCheck,
  list: lazy(async () => ({ default: (await loadUserPages()).UserList })),
  create: lazy(async () => ({ default: (await loadUserPages()).UserCreate })),
  edit: lazy(async () => ({ default: (await loadUserPages()).UserEdit })),
  show: lazy(async () => ({ default: (await loadUserPages()).UserShow })),
};
