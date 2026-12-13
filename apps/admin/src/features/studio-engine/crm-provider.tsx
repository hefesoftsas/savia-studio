import { ExternalLink } from "lucide-react";
import { lazy, Suspense } from "react";

export type StudioCrmProvider = "hubspot" | "salesforce" | "zoho" | "pipedrive";

const labels: Record<StudioCrmProvider, string> = {
  hubspot: "HubSpot",
  salesforce: "Salesforce",
  zoho: "Zoho CRM",
  pipedrive: "Pipedrive",
};

// The label and archive helpers are needed even on lists without CRM links.
const ProviderLogo = lazy(() =>
  import("./crm-provider-logo").catch(() => ({
    default: ExternalLinkFallback,
  })),
);

function ExternalLinkFallback({ className }: { className?: string }) {
  return <ExternalLink className={className} aria-hidden="true" />;
}

export function crmProviderLabel(provider: string): string {
  return isStudioCrmProvider(provider)
    ? labels[provider]
    : provider || "HubSpot";
}

export function CrmProviderIcon({
  provider,
  className,
}: {
  provider: StudioCrmProvider;
  className?: string;
}) {
  return (
    <Suspense fallback={<ExternalLinkFallback className={className} />}>
      <ProviderLogo provider={provider} className={className} />
    </Suspense>
  );
}

export function isStudioCrmProvider(value: string): value is StudioCrmProvider {
  return Object.hasOwn(labels, value);
}

export function isHubspotArchive(sourceId?: string, kind?: string): boolean {
  return kind === "crm" && sourceId === "hubspot";
}

export function isHubspotConnectionUnavailable(error: unknown): boolean {
  return (
    (error as { code?: unknown } | null | undefined)?.code ===
    "HUBSPOT_CONNECTION_UNAVAILABLE"
  );
}
