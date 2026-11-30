import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslate } from "ra-core";
import type { ApiClient } from "@/api/api-client";
import type { paths } from "@/api/generated/openapi";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n/core";
import { workspaceOptionMessages } from "./messages";
import { workspaceOptionAvailabilityKey } from "./workspace-option-availability";

type SettingsResponse =
  paths["/v1/tenants/{tenantId}/workspace-options"]["get"]["responses"][200]["content"]["application/json"];
type RuleResponse =
  paths["/v1/tenants/{tenantId}/workspace-options/{optionId}"]["put"]["responses"][200]["content"]["application/json"];
type OptionId = keyof SettingsResponse["data"]["rules"];
type Rule = RuleResponse["data"];
type Role = SettingsResponse["data"]["roles"][number];

const systemLabels = {
  platform_admin: "Platform administrator",
  tenant_admin: "Tenant administrator",
  agency_admin: "Agency administrator",
  operator: "Operator",
  viewer: "Viewer",
} as const;

function OptionForm({
  id,
  rule,
  roles,
  save,
}: {
  id: OptionId;
  rule: Rule;
  roles: Role[];
  save: (rule: Rule) => Promise<void>;
}) {
  const t = useMessages(workspaceOptionMessages);
  const translate = useTranslate();
  const title = translate(`savia.sidebar.items.${id}`);
  const [draft, setDraft] = useState<Rule>();
  const value = draft ?? rule;
  const mutation = useMutation({
    mutationFn: () =>
      save({
        ...value,
        roleIds:
          value.roleIds?.filter((id) => roles.some((role) => role.id === id)) ??
          null,
      }),
    onSuccess: () => setDraft(undefined),
  });
  const update = (rule: Rule) => {
    mutation.reset();
    setDraft(rule);
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (draft && !mutation.isPending) mutation.mutate();
      }}
    >
      <fieldset
        disabled={mutation.isPending}
        className="grid gap-4 rounded-lg border p-4"
      >
        <legend className="px-1 font-semibold">{title}</legend>
        <label className="flex min-h-8 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={value.enabled}
            onChange={(event) =>
              update({ ...value, enabled: event.target.checked })
            }
          />
          {t("Enabled for this workspace")}
        </label>
        <label className="flex min-h-8 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={value.roleIds === null}
            onChange={(event) =>
              update({ ...value, roleIds: event.target.checked ? null : [] })
            }
          />
          {t("All roles")}
        </label>
        {value.roleIds !== null && (
          <fieldset className="grid gap-1">
            <legend className="text-sm font-medium">
              {t("Allowed roles")}
            </legend>
            {roles.map((role) => {
              const label =
                systemLabels[role.systemRole as keyof typeof systemLabels];
              return (
                <label
                  key={role.id}
                  className="flex min-h-8 items-center gap-2 text-sm"
                >
                  <input
                    type="checkbox"
                    checked={value.roleIds?.includes(role.id) ?? false}
                    onChange={(event) => {
                      const roleIds = value.roleIds ?? [];
                      update({
                        ...value,
                        roleIds: event.target.checked
                          ? [...roleIds, role.id]
                          : roleIds.filter((id) => id !== role.id),
                      });
                    }}
                  />
                  {label ? t(label) : role.label}
                </label>
              );
            })}
          </fieldset>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            size="sm"
            disabled={!draft || mutation.isPending}
          >
            {t("Save")}
          </Button>
          {mutation.isError && (
            <span role="alert" className="text-sm text-destructive">
              {t("Could not save this option.")}
            </span>
          )}
          {mutation.isSuccess && (
            <span role="status" className="text-sm">
              {t("Option saved.")}
            </span>
          )}
        </div>
      </fieldset>
    </form>
  );
}

export function WorkspaceOptionsPanel({
  apiClient,
  scope,
}: {
  apiClient: ApiClient;
  scope: `tenant:${number}`;
}) {
  const t = useMessages(workspaceOptionMessages);
  const queryClient = useQueryClient();
  const path = `/v1/tenants/${scope.slice("tenant:".length)}/workspace-options`;
  const queryKey = ["access-control", "workspace-options", scope];
  const settings = useQuery({
    queryKey,
    refetchOnMount: "always",
    queryFn: async ({ signal }) =>
      (await apiClient.get<SettingsResponse>(path, { signal })).data,
  });
  if (settings.isPending) return <p role="status">{t("Loading options…")}</p>;
  if (settings.isError || !settings.data)
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p role="alert" className="text-sm text-destructive">
          {t("Could not load options.")}
        </p>
        <Button variant="outline" onClick={() => void settings.refetch()}>
          {t("Retry")}
        </Button>
      </div>
    );
  const { roles, rules } = settings.data;
  return (
    <section className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        {t("Choose which roles can open each option in this workspace.")}
      </p>
      <div className="grid items-start gap-4 md:grid-cols-3">
        {(Object.keys(rules) as OptionId[]).map((id) => (
          <OptionForm
            key={id}
            id={id}
            rule={rules[id]}
            roles={roles}
            save={async (rule) => {
              const { data } = await apiClient.put<RuleResponse>(
                `${path}/${id}`,
                rule,
              );
              await queryClient.cancelQueries({ queryKey, exact: true });
              queryClient.setQueryData<SettingsResponse["data"]>(
                queryKey,
                (previous) =>
                  previous && {
                    ...previous,
                    rules: { ...previous.rules, [id]: data },
                  },
              );
              void queryClient.invalidateQueries({
                queryKey: workspaceOptionAvailabilityKey,
              });
            }}
          />
        ))}
      </div>
    </section>
  );
}
