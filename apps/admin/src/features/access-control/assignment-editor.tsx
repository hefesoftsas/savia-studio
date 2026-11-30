import {
  useRealtimeRefresh,
  RemoteChangesNotice,
} from "@/realtime/use-realtime-refresh";
import { roleDisplayLabel, type VisibleAccessRole } from "./system-role";
import { useMessages } from "@/i18n/core";
import { accessMessages } from "@/i18n/locales/access";
import { EffectivePermissions } from "./effective-permissions";
import { useCallback, useEffect, useRef, useState } from "react";
import { Save } from "lucide-react";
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
  onSaved,
}: {
  client: AccessControlClient;
  scope: string;
  roles: AccessRole[];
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
  const atRoleLimit = selection.length >= MAX_CUSTOM_ROLES_PER_USER;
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
      setDirty(!sameRoleIds(revised, latest.roleIds));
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
      <div>
        <h2 className="text-lg font-semibold">{t("Members")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t(
            "Assign several roles to the same user. Their existing tenant membership and protected role remain in place.",
          )}
        </p>
      </div>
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
      <div className="grid max-w-md gap-3">
        <label className="grid gap-2 text-sm">
          {t("Search members")}
          <Input
            type="search"
            value={search}
            maxLength={100}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <label className="grid gap-2 text-sm">
          {t("User")}
          <select
            className="h-10 rounded-md border bg-background px-3"
            disabled={!selectableMembers?.length}
            value={principal}
            onChange={(e) =>
              selectMember(
                selectableMembers?.find((item) => item.id === e.target.value),
              )
            }
          >
            <option value="">{t("Select a user")}</option>
            {selectableMembers?.map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName} — {m.email}
              </option>
            ))}
          </select>
        </label>
        {enteredSearch && members?.length === 0 && !membersError && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("No members match your search.")}
          </p>
        )}
      </div>
      <ReadRefreshStatus
        refreshing={!members && !membersError}
        error={
          membersError ? t("Could not load workspace members.") : undefined
        }
        onRetry={() => setMembersRetry((value) => value + 1)}
        retryDisabled={!online || enteredSearch !== querySearch}
      />
      {principal && (
        <section className="space-y-2">
          <h3 className="text-sm font-medium">{t("System roles")}</h3>
          {(roles as VisibleAccessRole[])
            .filter(
              (role) =>
                role.protected &&
                role.assignedUsers?.some((user) => user.id === principal),
            )
            .map((role) => (
              <p key={role.id} className="text-sm">
                {roleDisplayLabel(role, t)}{" "}
                <span className="text-muted-foreground">
                  · {t("Read only")}
                </span>
              </p>
            ))}
          <p className="text-sm text-muted-foreground">
            {t(
              "System roles are inherited from identity or tenant membership. Custom assignments below do not remove that access.",
            )}
          </p>
        </section>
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
        <fieldset disabled={!online || busy || !snapshot} className="space-y-4">
          <legend className="mb-3 text-sm font-medium">
            {t("Custom roles")}
          </legend>
          {atRoleLimit && (
            <p role="status" className="text-sm text-muted-foreground">
              {t(
                "You can assign up to %{count} custom roles per user. Deselect a role to choose another.",
                { count: MAX_CUSTOM_ROLES_PER_USER },
              )}
            </p>
          )}
          {customRoles.map((r) => (
            <label key={r.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                disabled={
                  (!r.enabled || atRoleLimit) && !selection.includes(r.id)
                }
                checked={selection.includes(r.id)}
                onChange={(e) => {
                  setDirty(true);
                  setSelection(
                    e.target.checked
                      ? [...selection, r.id]
                      : selection.filter((id) => id !== r.id),
                  );
                }}
              />
              {r.label}
              {!r.enabled && t(" (disabled)")}
            </label>
          ))}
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
            className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
            disabled={
              conflict ||
              hasUnavailableRoles ||
              selection.length > MAX_CUSTOM_ROLES_PER_USER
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
              try {
                const result = await client.replaceAssignments({
                  scope,
                  principalId: principal,
                  roleIds: selection,
                  expectedRevision: snapshot.revision,
                });
                if (isCurrentSelection(originSelection)) {
                  setDirty(false);
                  setSnapshot({
                    roleIds: selection,
                    revision: result.revision,
                  });
                  setMessage("Roles saved.");
                }
                if (isCurrentSession()) onSaved();
              } catch (e) {
                if (isCurrentSelection(originSelection)) {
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
            <span className="sr-only sm:not-sr-only">
              {operation === "save" ? t("Saving…") : t("Save assignments")}
            </span>
          </Button>
        </fieldset>
      )}
      {principal && (
        <EffectivePermissions
          client={client}
          scope={scope}
          principalId={principal}
          revision={snapshot?.revision}
        />
      )}
    </section>
  );
}
