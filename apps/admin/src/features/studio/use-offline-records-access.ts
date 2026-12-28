import { useEffect, useMemo, useState } from "react";
import type { AppServices } from "@/app-services";
import type { OfflineRecordsAccess } from "@/local-data/workspaces";

// A disconnected direct link may reopen a verified replica. Never populate
// the general tenant selector or authorize tools using this narrow fallback.
export function useOfflineRecordsAccess(
  services: AppServices,
  generation: number,
  enabled: boolean,
  tenantId?: number,
  collection?: string,
) {
  const request = useMemo(
    () =>
      enabled && tenantId && collection && services.localData
        ? { tenantId, collection, services, generation }
        : undefined,
    [enabled, tenantId, collection, services, generation],
  );
  const [result, setResult] = useState<{
    request: NonNullable<typeof request>;
    access?: OfflineRecordsAccess;
  }>();
  useEffect(() => {
    if (!request) return;
    let active = true;
    let expiry: number | undefined;
    const clear = () => {
      if (active) setResult({ request });
    };
    void request.services.localData
      .offlineRecordsAccess(request.tenantId, request.collection)
      .then((access) => {
        if (!active) return;
        if (!access || access.expiresAt <= Date.now()) return clear();
        setResult({ request, access });
        expiry = window.setTimeout(clear, access.expiresAt - Date.now());
      }, clear);
    return () => {
      active = false;
      window.clearTimeout(expiry);
    };
  }, [request]);
  return {
    pending: !!request && result?.request !== request,
    access: request && result?.request === request ? result.access : undefined,
  };
}
