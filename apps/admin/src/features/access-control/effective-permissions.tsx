import { useState } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { Input } from "@/components/ui/input";
import { useMessages } from "@/i18n/core";
import { accessMessages } from "@/i18n/locales/access";
import { useQuery } from "@tanstack/react-query";
import { ReadRefreshStatus } from "@/components/admin/read-refresh-status";
import { useOnlineStatus } from "@/offline/use-online-status";
import type {
  AccessCatalog,
  AccessControlClient,
} from "@/api/access-control-client";
export function EffectivePermissions({
  client,
  scope,
  principalId,
  revision,
  catalog = [],
}: {
  client: AccessControlClient;
  scope: string;
  principalId: string;
  revision?: number;
  catalog?: AccessCatalog;
}) {
  const t = useMessages(accessMessages);
  const mobile = useIsMobile();
  const online = useOnlineStatus();
  const policy = useQuery({
    queryKey: ["access-control", "effective", scope, principalId, revision],
    queryFn: () => client.getEffective(scope, principalId),
  });
  const [search, setSearch] = useState("");
  const query = search.trim().toLocaleLowerCase();
  const labels = new Map<string, string>(
    catalog.map((r) => [
      r.resource,
      (r.resource.startsWith("page:") ? t("Page access") : t("Record access")) +
        " · " +
        r.label,
    ]),
  );
  const rows =
    policy.data?.grants.filter((g) =>
      [g.resource, labels.get(g.resource), t(g.action), ...g.fields]
        .join(" ")
        .toLocaleLowerCase()
        .includes(query),
    ) ?? [];
  return (
    <section className="flex min-h-0 min-w-0 flex-col gap-3">
      <Input
        type="search"
        aria-label={t("Find a role or permission")}
        placeholder={t("Resource") + " / " + t("Action") + " / " + t("Fields")}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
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
        <div
          className="min-h-0 overflow-auto overscroll-contain rounded-md border [&>[data-slot=table-container]]:overflow-visible"
          style={{ maxHeight: "55dvh" }}
          tabIndex={0}
        >
          <Table stackOnMobile={mobile} className="text-left">
            <TableHeader className="sticky top-0 bg-muted">
              <TableRow className="border-b">
                <TableHead scope="col" className="whitespace-normal px-2 py-2">
                  {t("Resource")}
                </TableHead>
                <TableHead scope="col" className="whitespace-normal py-2 pr-4">
                  {t("Action")}
                </TableHead>
                <TableHead scope="col" className="whitespace-normal py-2 pr-4">
                  {t("Fields")}
                </TableHead>
                <TableHead scope="col" className="whitespace-normal py-2">
                  {t("Record scope")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((g) => (
                <TableRow key={g.id} className="border-b">
                  <TableCell
                    mobileLabel={t("Resource")}
                    className="whitespace-normal px-2 py-2"
                    title={g.resource}
                  >
                    {labels.get(g.resource) ?? g.resource}
                  </TableCell>
                  <TableCell
                    mobileLabel={t("Action")}
                    className="whitespace-normal py-2 pr-4"
                  >
                    {g.action in accessMessages
                      ? t(g.action as keyof typeof accessMessages)
                      : g.action}
                  </TableCell>
                  <TableCell
                    mobileLabel={t("Fields")}
                    className="whitespace-normal py-2 pr-4"
                  >
                    {g.fields.join(", ") || t("None")}
                  </TableCell>
                  <TableCell
                    mobileLabel={t("Record scope")}
                    className="whitespace-normal py-2"
                  >
                    {"all" in g.predicate
                      ? t("All records")
                      : g.predicate.field === "$createdBy"
                        ? t("Created by user")
                        : t("Matching conditions")}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {!rows.length && policy.data.grants.length > 0 && (
            <p className="p-3 text-sm">{t("No matching access")}</p>
          )}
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
