import { useMessages } from "@/i18n/core";
import { accessMessages } from "@/i18n/locales/access";
import { useQuery } from "@tanstack/react-query";
import { ReadRefreshStatus } from "@/components/admin/read-refresh-status";
import { useOnlineStatus } from "@/offline/use-online-status";
import type { AccessControlClient } from "@/api/access-control-client";
export function EffectivePermissions({
  client,
  scope,
  principalId,
  revision,
}: {
  client: AccessControlClient;
  scope: string;
  principalId: string;
  revision?: number;
}) {
  const t = useMessages(accessMessages);
  const online = useOnlineStatus();
  const policy = useQuery({
    queryKey: ["access-control", "effective", scope, principalId, revision],
    queryFn: () => client.getEffective(scope, principalId),
  });
  return (
    <section className="space-y-3 border-t pt-5">
      <h3 className="font-medium">{t("Effective permissions")}</h3>
      <p className="max-w-prose text-sm text-muted-foreground">
        {t(
          "The server combines the user's protected role and custom roles. A field is available only when that rule's record condition matches.",
        )}
      </p>
      {policy.isPending && (
        <p role="status" className="text-sm">
          {t("Loading current permissions…")}
        </p>
      )}
      <ReadRefreshStatus
        refreshing={policy.isFetching && !policy.isPending}
        error={policy.error?.message}
        onRetry={() => void policy.refetch()}
        retryDisabled={!online}
      />
      {policy.data && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b">
                <th className="py-2 pr-4">{t("Resource")}</th>
                <th className="py-2 pr-4">{t("Action")}</th>
                <th className="py-2 pr-4">{t("Fields")}</th>
                <th className="py-2">{t("Record scope")}</th>
              </tr>
            </thead>
            <tbody>
              {policy.data.grants.map((g) => (
                <tr key={g.id} className="border-b">
                  <td className="py-2 pr-4">{g.resource}</td>
                  <td className="py-2 pr-4">
                    {g.action in accessMessages
                      ? t(g.action as keyof typeof accessMessages)
                      : g.action}
                  </td>
                  <td className="py-2 pr-4">
                    {g.fields.join(", ") || t("None")}
                  </td>
                  <td className="py-2">
                    {"all" in g.predicate
                      ? t("All records")
                      : g.predicate.field === "$createdBy"
                        ? t("Created by user")
                        : t("Matching conditions")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {policy.data.grants.length === 0 && (
            <p className="py-4">
              {t("This user has no grants in this workspace.")}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
