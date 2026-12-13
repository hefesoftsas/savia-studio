import Hubspot from "@thesvg/react/hubspot";
import Pipedrive from "@thesvg/react/pipedrive";
import Salesforce from "@thesvg/react/salesforce";
import Zoho from "@thesvg/react/zoho";
import type { StudioCrmProvider } from "./crm-provider";

const icons = {
  hubspot: Hubspot,
  salesforce: Salesforce,
  zoho: Zoho,
  pipedrive: Pipedrive,
};

export default function CrmProviderLogo({
  provider,
  className,
}: {
  provider: StudioCrmProvider;
  className?: string;
}) {
  const Icon = icons[provider];
  return <Icon className={className} aria-hidden="true" />;
}
