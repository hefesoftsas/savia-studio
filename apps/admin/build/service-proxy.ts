import type { ProxyOptions } from "vite";
import { SERVICE_ROUTE_EXACT } from "../src/service-routes.ts";

export function adminServiceProxy(
  target: string,
): Record<string, ProxyOptions> {
  // Preserve the public Host for authentication and tenant routing. The
  // realtime subscription upgrades through the same listener as HTTP.
  const http = { target, changeOrigin: false };
  const websocket = { ...http, ws: true };
  return {
    "/api": websocket,
    "/v1": websocket,
    "^/s/": http,
    "^/mcp/": http,
    "/.well-known": websocket,
    [SERVICE_ROUTE_EXACT.source]: http,
  };
}
