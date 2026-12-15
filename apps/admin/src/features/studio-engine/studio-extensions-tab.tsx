import { ArrowRight } from "lucide-react";
import { useMessages } from "@/i18n/core";
import { automationMessages } from "@/i18n/locales/automation";
import { Link as PluginLink } from "react-router-dom";
import SolutionManager from "./solution-manager";
import { getStudioRuntime } from "./runtime";

const noop = () => {};

export default function StudioExtensionsTab({
  onChanged = noop,
}: {
  onChanged?: () => void | Promise<unknown>;
}) {
  const t = useMessages(automationMessages);
  return (
    <>
      <SolutionManager onChanged={onChanged} />
      <PluginLink
        className="inline-flex items-center text-sm font-medium text-primary hover:underline"
        to={`/plugins?tenantId=${getStudioRuntime().tenantId ?? 0}`}
      >
        {t("Plugins")} <ArrowRight aria-hidden="true" className="ms-1 size-4" />
      </PluginLink>
    </>
  );
}
