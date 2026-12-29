import type { FlowCostUsage } from "@savia/flows-types";
import useSWR from "swr";
import { useAuth } from "./auth-context";
import { Button } from "./ui/button";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "./ui/card";
import { makeOrgRequest } from "@/services/utils";
import { useFlowsMessages } from "@/savia/core-messages";
import { usageFlowsMessages } from "@/savia/usage-messages";
import { useFlowsLocale } from "@/savia/locale";

export function FlowCostUsageCard() {
  const t = useFlowsMessages(usageFlowsMessages);
  const locale = useFlowsLocale();
  const { organization } = useAuth();
  const id = organization?.id;
  const { data, error, isLoading, mutate } = useSWR<FlowCostUsage>(
    id ? `/${id}/usage/limits` : null,
    id ? () => makeOrgRequest<FlowCostUsage>(id, "/usage/limits", "") : null,
    { revalidateOnFocus: true, revalidateOnReconnect: true },
  );
  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle>{t("Execution budget")}</CardTitle>
        <CardDescription>
          {t(
            "Usage and alerts for the current UTC day and month. Quotas are shared across Savia Flows.",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <p role="status">{t("Loading execution usage…")}</p>
        ) : error ? (
          <div role="alert" className="space-y-2">
            <p>{t("Execution usage is unavailable.")}</p>
            <Button variant="outline" size="sm" onClick={() => void mutate()}>
              {t("Retry")}
            </Button>
          </div>
        ) : data ? (
          <>
            <p className="text-sm">
              {t(
                data.executionsEnabled
                  ? "Executions enabled"
                  : "Executions paused",
              )}
              {!data.quotasEnabled
                ? ` · ${t("Quota tracking is disabled")}`
                : ""}
            </p>
            {data.quotasEnabled ? (
              <>
                <dl className="grid gap-4 sm:grid-cols-3">
                  <Metric
                    label={t("Your runs this month")}
                    value={data.organization.monthlyRuns.toLocaleString(locale)}
                  />
                  <Metric
                    label={t("Steps in those runs")}
                    value={data.organization.monthlySteps.toLocaleString(
                      locale,
                    )}
                  />
                  <Metric
                    label={t("Active runs across Flows")}
                    value={`${data.shared.activeRuns.toLocaleString(locale)} / ${data.limits.concurrentRuns?.toLocaleString(locale) ?? "—"}`}
                  />
                </dl>
                <dl className="grid gap-4 sm:grid-cols-2">
                  <Metric
                    label={t("Shared daily quota")}
                    value={`${data.shared.dailyRuns.toLocaleString(locale)} / ${data.limits.dailyRuns?.toLocaleString(locale) ?? "—"}`}
                  />
                  <Metric
                    label={t("Shared monthly quota")}
                    value={`${data.shared.monthlyRuns.toLocaleString(locale)} / ${data.limits.monthlyRuns?.toLocaleString(locale) ?? "—"}`}
                  />
                </dl>
                {data.alerts.map((alert) => (
                  <p
                    key={alert.period}
                    role="alert"
                    className="rounded-md border border-border bg-muted p-3 text-sm"
                  >
                    {t(
                      `${alert.period === "day" ? "Daily" : "Monthly"} quota ${alert.level === "exhausted" ? "exhausted" : "nearly exhausted"}`,
                    )}
                    : {alert.percentage}%.{" "}
                    {t(
                      alert.level === "exhausted"
                        ? "New runs cannot start until the quota resets."
                        : "Review frequent triggers and batch collection changes.",
                    )}
                  </p>
                ))}
              </>
            ) : null}
            <p className="text-xs text-muted-foreground">
              {t(
                "These are operational limits, not a Cloudflare invoice or a guaranteed spending cap. CPU, storage and other Savia services also affect billing.",
              )}
            </p>
          </>
        ) : (
          <p>{t("No execution usage available.")}</p>
        )}
      </CardContent>
    </Card>
  );
}
function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words text-lg font-semibold tabular-nums">
        {value}
      </dd>
    </div>
  );
}
