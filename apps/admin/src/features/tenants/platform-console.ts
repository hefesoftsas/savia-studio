import { createContext, useContext } from "react";
import { matchPath } from "react-router-dom";
import { parseStudioSearch } from "@/features/studio/studio-navigation";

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
  "/savia-request",
  "/savia-request/docs",
  "/provider-credentials",
];

export function isPlatformConsoleRoute(pathname: string, search = "") {
  if (administrationRoutes.some((route) => matchPath(route, pathname)))
    return true;

  return (
    ["/studio", "/crm", "/plugin-studio"].some((route) =>
      matchPath(route, pathname),
    ) && (parseStudioSearch(search).tenantId ?? 0) > 0
  );
}
