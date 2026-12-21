import { useMessages } from "@/i18n/core";
import { accessMessages } from "@/i18n/locales/access";
import { useState } from "react";
import {
  ChevronsDown,
  ChevronsUp,
  ChevronRight,
  Users,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AccessCatalog, AccessRole } from "@/api/access-control-client";

export type VisibleAccessRole = AccessRole & {
  source?: "system" | "custom";
  assignedUsers?: { id: string; displayName: string; email: string | null }[];
};
export function roleDisplayLabel(
  role: AccessRole,
  t: (key: keyof typeof accessMessages) => string,
) {
  const names: Record<string, keyof typeof accessMessages> = {
    platform_admin: "Platform administrator",
    tenant_admin: "Tenant administrator",
    agency_admin: "Tenant administrator",
    tenant_member: "Tenant member",
    agency_user: "Tenant member",
  };
  return role.protected && names[role.legacy_role ?? role.name]
    ? t(names[role.legacy_role ?? role.name])
    : role.label;
}
export function SystemRoleDetails({
  role,
  catalog = [],
}: {
  role: VisibleAccessRole;
  catalog?: AccessCatalog;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const t = useMessages(accessMessages);
  const [query, setQuery] = useState("");
  const actionName = (action: string) =>
    Object.hasOwn(accessMessages, action)
      ? t(action as keyof typeof accessMessages)
      : action;
  const normalize = (value: string) =>
    value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
  const groups = new Map<string, Map<string, typeof role.grants>>();
  const labels = new Map(catalog.map((entry) => [entry.resource, entry.label]));
  const kind = (resource: string) =>
    resource.startsWith("collection:")
      ? t("Data")
      : resource.startsWith("page:")
        ? t("Page")
        : t("Resource");
  for (const grant of role.grants) {
    const resource = grant.resource;
    const label =
      labels.get(resource) ||
      resource.slice(resource.indexOf(":") + 1).replaceAll("_", " ");
    const group = groups.get(label) ?? new Map<string, typeof role.grants>();
    group.set(resource, [...(group.get(resource) ?? []), grant]);
    groups.set(label, group);
  }
  const visible = [...groups].filter(
    ([label, group]) =>
      normalize(label).includes(normalize(query)) ||
      [...group].some(
        ([resource, grants]) =>
          normalize(kind(resource)).includes(normalize(query)) ||
          grants.some((g) =>
            normalize(actionName(g.action)).includes(normalize(query)),
          ),
      ),
  );
  const allOpen =
    visible.length > 0 && visible.every(([label]) => expanded.has(label));
  return (
    <section className="space-y-3 [overflow-wrap:anywhere]">
      <header className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <ShieldCheck className="size-5 text-primary" aria-hidden="true" />
          <h2 className="text-base font-semibold">
            {roleDisplayLabel(role, t)}
          </h2>
          <span className="rounded-full bg-muted px-2 py-1 text-xs">
            {t("Protected role")}
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          {role.legacy_role === "platform_admin" ||
          role.name === "platform_admin"
            ? t(
                "This access comes from the user's platform administrator assignment, not from a role created in this tenant. It grants administration across the platform.",
              )
            : t(
                "This access comes from the user's membership in this tenant. It is managed through membership, not through custom role assignments.",
              )}
        </p>
      </header>
      <details
        open={(role.assignedUsers?.length ?? 0) <= 3}
        className="group rounded-lg bg-muted/50 px-3 py-2 text-sm"
      >
        <summary
          data-access-tour="users"
          className="flex cursor-pointer items-center gap-2 font-medium focus-visible:outline-ring [&::-webkit-details-marker]:hidden [&:open]:text-primary"
        >
          <Users className="size-4 text-primary" aria-hidden="true" />
          {t("Assigned users")} ({role.assignedUsers?.length ?? 0}){" "}
          <ChevronRight
            aria-hidden="true"
            className="ml-auto size-4 group-open:rotate-90"
          />
        </summary>
        {role.assignedUsers?.length ? (
          <ul className="divide-y">
            {role.assignedUsers.map((user) => (
              <li key={user.id} className="py-2 text-sm">
                <strong className="block">{user.displayName}</strong>
                <span className="break-all text-muted-foreground">
                  {user.email ?? user.id}
                </span>
                {role.assignedUsers!.some(
                  (other) =>
                    other.id !== user.id &&
                    other.email === user.email &&
                    other.displayName === user.displayName,
                ) && (
                  <span className="block break-all text-xs text-muted-foreground">
                    {t("ID")}: {user.id}
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t("No assigned users.")}
          </p>
        )}
      </details>
      <details className="group/resources border-t">
        <summary
          data-access-tour="inspect"
          className="flex cursor-pointer items-center gap-2 py-3 text-sm font-medium text-primary [&::-webkit-details-marker]:hidden"
        >
          <ChevronRight
            aria-hidden="true"
            className="size-4 group-open/resources:rotate-90"
          />
          {t("Review permissions")} ({groups.size})
        </summary>
        {role.grants.length ? (
          <div>
            <div className="flex flex-wrap items-center gap-2 pb-2">
              <h3 className="mr-auto text-sm font-semibold">
                {t("Permissions")}
              </h3>
              <input
                type="search"
                className="h-9 min-w-0 flex-1 max-w-full max-sm:basis-full rounded-md border bg-background px-3 text-sm max-sm:order-last max-sm:w-full"
                aria-label={t("Find a resource or action")}
                placeholder={t("Find a resource or action")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={!visible.length}
                onClick={() => {
                  const next = new Set(expanded);
                  for (const [label] of visible) {
                    if (allOpen) next.delete(label);
                    else next.add(label);
                  }
                  setExpanded(next);
                }}
              >
                {allOpen ? (
                  <ChevronsUp aria-hidden="true" />
                ) : (
                  <ChevronsDown aria-hidden="true" />
                )}
                {allOpen ? t("Collapse all") : t("Expand all")}
              </Button>
            </div>
            {!visible.length && (
              <p className="py-4 text-center text-sm text-muted-foreground">
                {t("No matching access")}
              </p>
            )}
            <div className="divide-y border-t">
              {visible.map(([label, group]) => (
                <details
                  key={label}
                  className="group"
                  open={expanded.has(label)}
                >
                  <summary
                    className="flex cursor-pointer flex-wrap items-center gap-2 rounded-md px-1 py-2.5 text-sm hover:bg-muted/50 focus-visible:outline-ring [&::-webkit-details-marker]:hidden"
                    onClick={(event) => {
                      event.preventDefault();
                      const next = new Set(expanded);
                      if (next.has(label)) next.delete(label);
                      else next.add(label);
                      setExpanded(next);
                    }}
                  >
                    <ChevronRight
                      aria-hidden="true"
                      className="size-4 text-primary group-open:rotate-90"
                    />
                    <span className="min-w-0 flex-1 font-medium">{label}</span>
                    {[...group].map(([resource, grants]) => (
                      <span
                        key={resource}
                        className="rounded-md bg-muted px-2 py-1 text-xs tabular-nums"
                      >
                        {kind(resource)} · {grants.length}
                      </span>
                    ))}
                  </summary>
                  {[...group].map(([resource, grants]) => (
                    <section
                      key={resource}
                      className="mb-2 rounded-lg bg-muted/30 px-3 py-2"
                    >
                      <h4 className="text-xs font-semibold text-primary">
                        {kind(resource)}
                      </h4>
                      <dl className="divide-y text-sm">
                        {grants.map((grant) => (
                          <div
                            key={grant.id}
                            className="grid gap-1 py-1.5 sm:grid-cols-[10rem_1fr]"
                          >
                            <dt className="font-medium">
                              {actionName(grant.action)}
                            </dt>
                            <dd className="min-w-0 text-muted-foreground">
                              {"all" in grant.predicate
                                ? t("All records")
                                : t("Matching conditions")}
                              {grant.fields.length > 0 && (
                                <p>
                                  {t("Fields")}: {grant.fields.join(", ")}
                                </p>
                              )}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </section>
                  ))}
                </details>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t(
              "No resource-specific permissions to list yet. The system role remains assigned.",
            )}
          </p>
        )}
      </details>
    </section>
  );
}
