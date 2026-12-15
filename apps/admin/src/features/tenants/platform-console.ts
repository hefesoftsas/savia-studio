import { createContext, useContext } from "react";
import { matchPath } from "react-router-dom";
import { parseStudioSearch } from "@/features/studio/studio-navigation";
import {
  isSaviaRequestPath,
  readSaviaRequestTenantId,
} from "@/features/savia-request/savia-request-route";

export const platformConsoleHome = "/tenants";
export const PlatformConsoleContext = createContext(false);

export function usePlatformConsole() {
  return useContext(PlatformConsoleContext);
}

const administrationRoutes = [
  "/tenants/*",
  "/users/*",
  "/tenant-branding",
  "/roles",
  "/account",
  "/service-credentials",
  "/assistant-configuration",
];

export function isPlatformConsoleRoute(pathname: string, search = "") {
  if (administrationRoutes.some((route) => matchPath(route, pathname)))
    return true;

  if (isSaviaRequestPath(pathname))
    return readSaviaRequestTenantId(search) !== undefined;

  return (
    ["/studio", "/studio/plugins/*", "/crm", "/plugin-studio", "/plugins"].some(
      (route) => matchPath(route, pathname),
    ) && (parseStudioSearch(search).tenantId ?? 0) > 0
  );
}
