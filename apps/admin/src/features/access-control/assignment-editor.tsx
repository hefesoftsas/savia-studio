import { PermissionBoard, allowedFields } from "./permission-board";
import {
  useRealtimeRefresh,
  RemoteChangesNotice,
} from "@/realtime/use-realtime-refresh";
import { roleDisplayLabel, type VisibleAccessRole } from "./system-role";
import { useMessages } from "@/i18n/core";
import { accessMessages } from "@/i18n/locales/access";
import { EffectivePermissions } from "./effective-permissions";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Save, ChevronRight, UserRound, ShieldCheck } from "lucide-react";
import { ReadRefreshStatus } from "@/components/admin/read-refresh-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useOnlineStatus } from "@/offline/use-online-status";
import { getSessionReadsPaused } from "@/auth/logout-progress";
import {
  getSessionGeneration,
  useSessionGeneration,
} from "@/auth/session-scope";
import { MAX_CUSTOM_ROLES_PER_USER } from "@savia/studio-shared/user-access-limits";
import { ApiClientError } from "@/api/api-client";
import { isReadAccessDenied } from "@/queries/read-state";
import { useDebouncedSearch } from "@/features/studio-engine/use-debounced-search";
import type {
  AccessControlClient,
  AccessRole,
  AccessCatalog,
  RoleInput,
} from "@/api/access-control-client";

type AssignmentSnapshot = Awaited<
  ReturnType<AccessControlClient["getAssignments"]>
>;
type Member = Awaited<ReturnType<AccessControlClient["getMembers"]>>[number];

function sameRoleIds(before: string[], after: string[]) {
  const beforeIds = new Set(before);
  const afterIds = new Set(after);
  return (
    beforeIds.size === afterIds.size &&
    [...beforeIds].every((id) => afterIds.has(id))
  );
}

export function AssignmentEditor({
  client,
  scope,
  roles,
  catalog = [],
  onSaved,
}: {
  client: AccessControlClient;
  scope: string;
  roles: AccessRole[];
  catalog?: AccessCatalog;
  onSaved: () => void;
}) {
  const t = useMessages(accessMessages);
  const [search, setSearch] = useState("");
  const enteredSearch = search.trim();
  const querySearch = useDebouncedSearch(enteredSearch);
  const [roster, setRoster] = useState<{ search: string; members: Member[] }>();
  const members = roster?.search === enteredSearch ? roster.members : undefined;
  const [rosterError, setRosterError] = useState<
    "access-denied" | { search: string }
  >();
  const membersError =
    rosterError === "access-denied" || rosterError?.search === enteredSearch;
  const [membersRetry, setMembersRetry] = useState(0);

  const [member, setMember] = useState<Member>();
  const principal = member?.id ?? "";
  const [assignmentsError, setAssignmentsError] = useState(false);
  const [assignmentsRetry, setAssignmentsRetry] = useState(0);
  const [selection, setSelection] = useState<string[]>([]),
    [snapshot, setSnapshot] = useState<AssignmentSnapshot>(),
    [error, setError] = useState(""),
    [operation, setOperation] = useState<"save" | "review">(),
    [conflict, setConflict] = useState(false),
    [message, setMessage] = useState("");
  const busy = operation !== undefined;
  const online = useOnlineStatus();
  const generation = useSessionGeneration();
  const selectionVersion = useRef(0);
  const rosterVersion = useRef(0);
  const isCurrentSession = useCallback(
    () => generation === getSessionGeneration() && !getSessionReadsPaused(),
    [generation],
  );
  const isCurrentSelection = useCallback(
    (version: number) =>
      isCurrentSession() && selectionVersion.current === version,
    [isCurrentSession],
  );
  const [grants, setGrants] = useState<RoleInput["grants"]>([]);
  const [roleLabel, setRoleLabel] = useState("");
  const missingFields = grants.some((g) => {
    const entry = catalog.find((r) => r.resource === g.resource);
    return (
      !entry ||
      entry.restricted ||
      !entry.actions.includes(g.action) ||
      (allowedFields(entry, g.action).length > 0 && !g.fields.length)
    );
  });
  const count = selection.length + Number(grants.length > 0);
  const atRoleLimit = count >= MAX_CUSTOM_ROLES_PER_USER;
  const customRoles = roles.filter((role) => !role.protected);
  const enabledRoleIds = new Set(
    customRoles.filter((role) => role.enabled).map((role) => role.id),
  );
  const unavailableRoleIds = new Set(
    selection.filter((id) => !enabledRoleIds.has(id)),
  );
  const hasUnavailableRoles = unavailableRoleIds.size > 0;
  const [dirty, setDirty] = useState(false);
  const [remoteVersion, setRemoteVersion] = useState(0);
  const selectMember = useCallback((next?: Member) => {
    selectionVersion.current += 1;
    setDirty(false);
    setSnapshot(undefined);
    setSelection([]);
    setGrants([]);
    setRoleLabel("");
    setConflict(false);
    setMessage("");
    setError("");
    setAssignmentsError(false);

    setMember(next);
  }, []);
  const denyRoster = useCallback(() => {
    rosterVersion.current += 1;
    setRoster(undefined);
    setRosterError("access-denied");
    selectMember();
  }, [selectMember]);
  const closeUnavailableMember = useCallback(
    (error: unknown, principalId: string) => {
      if (isReadAccessDenied(error)) {
        denyRoster();
        return true;
      }
      if (
        error instanceof ApiClientError &&
        error.status === 404 &&
        error.code === "PRINCIPAL_NOT_FOUND"
      ) {
        rosterVersion.current += 1;
        setRoster(
          (current) =>
            current && {
              ...current,
              members: current.members.filter(
                (item) => item.id !== principalId,
              ),
            },
        );
        setMembersRetry((value) => value + 1);
        selectMember();
        setMessage("This user is no longer available in this workspace.");
        return true;
      }
      return false;
    },
    [denyRoster, selectMember],
  );
  const remote = useRealtimeRefresh({
    topics: ["access-control"],
    tenantId: Number(scope.slice(7)),
    blocked: dirty || busy,
    refreshScope: `${principal}:${snapshot?.revision ?? "pending"}`,
    refresh: () => {
      setDirty(false);
      setRemoteVersion((value) => value + 1);
    },
  });
  useEffect(() => {
    let active = true;
    const version = ++rosterVersion.current;
    const isCurrentRead = () =>
      active && rosterVersion.current === version && isCurrentSession();
    setRosterError(undefined);
    client
      .getMembers(scope, querySearch)
      .then((m) => {
        if (isCurrentRead()) setRoster({ search: querySearch, members: m });
      })
      .catch((error) => {
        if (!isCurrentRead()) return;
        if (isReadAccessDenied(error)) denyRoster();
        else setRosterError({ search: querySearch });
      });
    return () => {
      active = false;
    };
  }, [
    scope,
    client,
    querySearch,
    remoteVersion,
    membersRetry,
    denyRoster,
    isCurrentSession,
  ]);
  useEffect(() => {
    if (!principal) return;
    let active = true;
    const version = selectionVersion.current;
    const isCurrentRead = () => active && isCurrentSelection(version);
    setSnapshot(undefined);
    setSelection([]);
    setGrants([]);
    setRoleLabel("");
    setConflict(false);
    setMessage("");
    setAssignmentsError(false);
    client
      .getAssignments(scope, principal)
      .then((a) => {
        if (isCurrentRead()) {
          setSelection(a.roleIds);
          setSnapshot(a);
        }
      })
      .catch((error) => {
        if (isCurrentRead() && !closeUnavailableMember(error, principal))
          setAssignmentsError(true);
      });
    return () => {
      active = false;
    };
  }, [
    scope,
    principal,
    client,
    remoteVersion,
    assignmentsRetry,
    isCurrentSelection,
    closeUnavailableMember,
  ]);
  // The roster is capped. Only an explicit assignment response can confirm removal.
  const selectableMembers =
    member && !members?.some((item) => item.id === principal)
      ? [member, ...(members ?? [])]
      : members;
  const noChoices = selectableMembers?.length === 0 && !membersError;
  async function reviewUnavailableRoles() {
    if (
      !snapshot ||
      !hasUnavailableRoles ||
      conflict ||
      busy ||
      !isCurrentSession()
    )
      return;
    const originSelection = selectionVersion.current;
    const withoutUnavailable = (roleIds: string[]) =>
      roleIds.filter((id) => !unavailableRoleIds.has(id));
    const obsoleteAssignments = new Set(
      snapshot.roleIds.filter((id) => unavailableRoleIds.has(id)),
    );
    const withoutObsoleteAssignments = (roleIds: string[]) =>
      roleIds.filter((id) => !obsoleteAssignments.has(id));
    setOperation("review");
    setError("");
    try {
      const latest = await client.getAssignments(scope, principal);
      if (!isCurrentSelection(originSelection)) return;
      if (
        !sameRoleIds(
          withoutObsoleteAssignments(snapshot.roleIds),
          withoutObsoleteAssignments(latest.roleIds),
        )
      ) {
        setConflict(true);
        return;
      }
      const revised = withoutUnavailable(selection);
      setSnapshot(latest);
      setSelection(revised);
      setDirty(grants.length > 0 || !sameRoleIds(revised, latest.roleIds));
      setMessage(
        "Some selected roles are no longer available and were removed.",
      );
    } catch (e) {
      if (
        isCurrentSelection(originSelection) &&
        !closeUnavailableMember(e, principal)
      ) {
        setError(
          e instanceof Error ? e.message : t("Unable to load tenant roles."),
        );
      }
    } finally {
      setOperation(undefined);
    }
  }
  return (
    <section className="space-y-5">
      <RemoteChangesNotice
        {...remote}
        changed={remote.changed || conflict}
        disabled={busy}
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {Object.hasOwn(accessMessages, error)
            ? t(error as keyof typeof accessMessages)
            : error}
        </p>
      )}
      {message && (
        <p role="status" className="text-sm">
          {Object.hasOwn(accessMessages, message)
            ? t(message as keyof typeof accessMessages)
            : message}
        </p>
      )}
      <div
        data-access-tour="member"
        className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2"
      >
        <label
          className={`flex min-w-0 flex-col gap-2 text-sm ${noChoices ? "sm:col-span-2" : ""}`}
        >
          {t("Search members")}
          <Input
            type="search"
            placeholder={t("Name or email")}
            value={search}
            maxLength={100}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        {!noChoices && (
          <label className="flex min-w-0 flex-col gap-2 text-sm">
            {t("User")}
            <select
              className="h-9 w-full min-w-0 max-w-full truncate rounded-md border bg-background px-3"
              disabled={!selectableMembers?.length}
              value={principal}
              onChange={(e) => {
                if (
                  dirty &&
                  !busy &&
                  !window.confirm(t("Discard unsaved changes?"))
                )
                  return;
                selectMember(
                  selectableMembers?.find((item) => item.id === e.target.value),
                );
              }}
            >
              <option value="">{t("Select a user")}</option>
              {selectableMembers?.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName} — {m.email}
                </option>
              ))}
            </select>
          </label>
        )}
        {members?.length === 0 && !membersError && (
          <p
            role="status"
            className="text-sm text-muted-foreground sm:col-span-2"
          >
            {enteredSearch
              ? t("No members match your search.")
              : t("No members are available in this workspace yet.")}
          </p>
        )}
      </div>
      {!principal && !!members?.length && (
        <div className="max-h-80 divide-y overflow-auto rounded-xl border">
          {members.map((m) => (
            <button
              type="button"
              key={m.id}
              onClick={() => selectMember(m)}
              className="flex w-full items-center gap-3 p-3 text-left text-sm hover:bg-muted"
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
                <UserRound className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <strong className="block truncate font-medium">
                  {m.displayName}
                </strong>
                <span className="block truncate text-xs text-muted-foreground">
                  {m.email}
                </span>
              </span>
              <ChevronRight className="size-4 text-muted-foreground" />
            </button>
          ))}
        </div>
      )}
      <ReadRefreshStatus
        refreshing={!members && !membersError}
        error={
          membersError ? t("Could not load workspace members.") : undefined
        }
        onRetry={() => setMembersRetry((value) => value + 1)}
        retryDisabled={!online || enteredSearch !== querySearch}
      />
      {principal && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {(roles as VisibleAccessRole[])
            .filter(
              (r) =>
                r.protected && r.assignedUsers?.some((u) => u.id === principal),
            )
            .map((r) => (
              <p className="text-sm text-muted-foreground" key={r.id}>
                {roleDisplayLabel(r, t)} · {t("Read only")}
              </p>
            ))}
          <Dialog key={principal}>
            <DialogTrigger asChild>
              <Button
                data-access-tour="effective"
                variant="outline"
                size="sm"
                type="button"
              >
                <ShieldCheck aria-hidden />
                {t("Effective permissions")}
              </Button>
            </DialogTrigger>
            <DialogContent className="flex max-h-[85dvh] min-w-0 flex-col gap-3 overflow-hidden p-4 sm:max-w-4xl sm:p-6">
              <div className="min-w-0 pr-6">
                <DialogTitle>{t("Effective permissions")}</DialogTitle>
                <DialogDescription className="truncate">
                  {member?.displayName} · {member?.email}
                </DialogDescription>
              </div>
              <EffectivePermissions
                client={client}
                scope={scope}
                principalId={principal}
                revision={snapshot?.revision}
                catalog={catalog}
              />
            </DialogContent>
          </Dialog>
        </div>
      )}
      {principal && (
        <ReadRefreshStatus
          refreshing={!snapshot && !assignmentsError}
          error={
            assignmentsError
              ? t("Could not load assignments for this user.")
              : undefined
          }
          onRetry={() => setAssignmentsRetry((value) => value + 1)}
          retryDisabled={!online}
        />
      )}
      {principal && (
        <fieldset
          disabled={!online || busy || !snapshot}
          className="min-w-0 space-y-4"
        >
          <legend className="sr-only">{t("Permissions")}</legend>
          {atRoleLimit && (
            <p role="status" className="text-sm text-muted-foreground">
              {t(
                "You can assign up to %{count} custom roles per user. Deselect a role to choose another.",
                { count: MAX_CUSTOM_ROLES_PER_USER },
              )}
            </p>
          )}
          <PermissionBoard
            key={principal}
            user={member?.displayName || member?.email || principal}
            catalog={catalog}
            roles={customRoles}
            selection={selection}
            grants={grants}
            limit={atRoleLimit}
            locked={!online || busy || !snapshot || conflict}
            onRoles={(ids) => {
              setSelection(ids);
              setDirty(
                grants.length > 0 || !sameRoleIds(ids, snapshot?.roleIds ?? []),
              );
              setMessage("");
              setError("");
            }}
            onGrants={(items) => {
              if (!grants.length && items.length)
                setRoleLabel(
                  (member?.displayName + " · " + t("Permissions")).slice(
                    0,
                    120,
                  ),
                );
              setGrants(items);
              setDirty(
                items.length > 0 ||
                  !sameRoleIds(selection, snapshot?.roleIds ?? []),
              );
              setMessage("");
              setError("");
            }}
          />
          {grants.length > 0 && (
            <div className="space-y-2 rounded-lg border p-3 text-sm">
              <label className="grid gap-1">
                {t("Name for the new role")}
                <Input
                  maxLength={120}
                  value={roleLabel}
                  onChange={(e) => setRoleLabel(e.target.value)}
                />
              </label>
              <p>
                {t(
                  "These permissions will be saved as a new role and assigned to this user.",
                )}
              </p>
              {missingFields && (
                <p role="status">
                  {t("Choose at least one field for each data permission.")}
                </p>
              )}
            </div>
          )}
          {dirty && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span role="status">{t("Pending changes")}</span>
              {customRoles
                .filter(
                  (r) =>
                    selection.includes(r.id) !==
                    snapshot?.roleIds.includes(r.id),
                )
                .map((r) => (
                  <span key={r.id} className="rounded-md bg-muted px-2 py-1">
                    {selection.includes(r.id) ? "+" : "−"} {r.label}
                  </span>
                ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setSelection(snapshot?.roleIds ?? []);
                  setGrants([]);
                  setDirty(false);
                  setError("");
                  setMessage("");
                }}
              >
                {t("Discard changes")}
              </Button>
            </div>
          )}
          {hasUnavailableRoles && !conflict && (
            <div className="flex flex-wrap items-center gap-2">
              <p role="alert" className="text-sm">
                {t("Some selected roles are no longer available.")}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={reviewUnavailableRoles}
              >
                {t(
                  operation === "review"
                    ? "Reloading…"
                    : "Remove unavailable roles",
                )}
              </Button>
            </div>
          )}
          <Button
            data-access-tour="save"
            className="max-sm:w-full"
            disabled={
              conflict ||
              hasUnavailableRoles ||
              missingFields ||
              (grants.length > 0 && !roleLabel.trim()) ||
              count > MAX_CUSTOM_ROLES_PER_USER
            }
            onClick={async () => {
              if (
                !snapshot ||
                busy ||
                conflict ||
                hasUnavailableRoles ||
                !isCurrentSession()
              )
                return;
              const originSelection = selectionVersion.current;
              setOperation("save");
              setError("");
              let created = false;
              let roleIds = selection;
              let expectedRevision = snapshot.revision;
              try {
                if (grants.length) {
                  if (
                    missingFields ||
                    !roleLabel.trim() ||
                    count > MAX_CUSTOM_ROLES_PER_USER
                  )
                    return;
                  const role = await client.saveRole({
                    scope,
                    expectedRevision,
                    name: "access_" + crypto.randomUUID(),
                    label: roleLabel.trim(),
                    description: "",
                    enabled: true,
                    grants,
                  });
                  created = true;
                  if (!isCurrentSelection(originSelection)) {
                    if (isCurrentSession()) onSaved();
                    return;
                  }
                  expectedRevision = role.revision;
                  roleIds = [...selection, role.id];
                }
                const result = await client.replaceAssignments({
                  scope,
                  principalId: principal,
                  roleIds,
                  expectedRevision,
                });
                if (isCurrentSelection(originSelection)) {
                  setDirty(false);
                  setSnapshot({
                    roleIds,
                    revision: result.revision,
                  });
                  setSelection(roleIds);
                  setGrants([]);
                  setMessage("Roles saved.");
                }
                if (isCurrentSession()) onSaved();
              } catch (e) {
                if (created && isCurrentSession()) onSaved();
                if (isCurrentSelection(originSelection)) {
                  if (created) {
                    setConflict(true);
                    setError(
                      t("Role created. Check the assignment before retrying."),
                    );
                    return;
                  }
                  if (
                    e instanceof ApiClientError &&
                    e.status === 409 &&
                    e.code === "ACCESS_CHANGED"
                  ) {
                    setConflict(true);
                  } else {
                    setError(
                      e instanceof Error
                        ? e.message
                        : t("Unable to assign roles"),
                    );
                  }
                }
              } finally {
                setOperation(undefined);
              }
            }}
          >
            <Save aria-hidden="true" />
            <span>
              {operation === "save" ? t("Saving…") : t("Save assignments")}
            </span>
          </Button>
        </fieldset>
      )}
    </section>
  );
}
