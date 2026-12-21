import { SystemRoleDetails } from "./system-role";
import { useMessages } from "@/i18n/core";
import { accessMessages } from "@/i18n/locales/access";
import { accessPredicateSchema } from "@savia/studio-shared/access-control";
import { useState } from "react";
import { createPortal } from "react-dom";
import { Save, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOnlineStatus } from "@/offline/use-online-status";
import { ApiClientError } from "@/api/api-client";
import type {
  AccessRole,
  AccessCatalog,
  RoleInput,
} from "@/api/access-control-client";
import { GrantEditor } from "./grant-editor";

const roleEditorFormId = "access-role-editor";

function makeRoleDraft(
  scope: string,
  revision: number,
  role?: AccessRole,
): RoleInput {
  return {
    scope,
    expectedRevision: revision,
    name: role?.name ?? "",
    label: role?.label ?? "",
    description: role?.description ?? "",
    enabled: role?.enabled ?? true,
    grants:
      role?.grants.map(({ resource, action, predicate, fields }) => ({
        resource,
        action,
        predicate,
        fields,
      })) ?? [],
  };
}

export function RoleEditor({
  scope,
  revision,
  role,
  catalog,
  onSave,
  onDelete,
  onReload,
  headerSaveTarget,
  unavailable = false,
}: {
  unavailable?: boolean;
  scope: string;
  revision: number;
  role?: AccessRole;
  catalog: AccessCatalog;
  headerSaveTarget?: HTMLElement | null;
  onDelete?: (id: string, revision: number) => Promise<void>;
  onReload?: () => Promise<{ revision: number; role?: AccessRole } | undefined>;
  onSave: (input: RoleInput, id?: string) => Promise<unknown>;
}) {
  const t = useMessages(accessMessages);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState(() =>
    makeRoleDraft(scope, revision, role),
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [reloading, setReloading] = useState(false);
  const [conflict, setConflict] = useState(false);
  const online = useOnlineStatus();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const stale = conflict || revision !== draft.expectedRevision;
  const writeBlocked = busy || reloading || !online || unavailable || stale;
  function reportWriteError(
    error: unknown,
    fallback: "Unable to save role" | "Unable to delete role",
  ) {
    if (
      error instanceof ApiClientError &&
      error.status === 409 &&
      error.code === "ACCESS_CHANGED"
    ) {
      setConflict(true);
      return;
    }
    setError(error instanceof Error ? error.message : t(fallback));
  }
  async function reloadDraft() {
    setReloading(true);
    setError("");
    try {
      const latest = onReload ? await onReload() : { revision, role };
      if (!latest || (role && !latest.role)) return;
      setDraft(
        role
          ? makeRoleDraft(scope, latest.revision, latest.role)
          : {
              ...draft,
              expectedRevision: latest.revision,
            },
      );
      setConflict(false);
      setConfirmDelete(false);
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : t("Unable to load tenant roles."),
      );
    } finally {
      setReloading(false);
    }
  }
  if (role?.protected)
    return <SystemRoleDetails role={role} catalog={catalog} />;
  const normalize = (text: string) =>
    text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
  const matches = (entry: AccessCatalog[number]) =>
    normalize(entry.label).includes(normalize(search)) ||
    entry.actions.some((action) =>
      normalize(
        Object.hasOwn(accessMessages, action)
          ? t(action as keyof typeof accessMessages)
          : action,
      ).includes(normalize(search)),
    );
  const saveContent = (
    <>
      <Save aria-hidden="true" />
      <span className="sr-only sm:not-sr-only">
        {t(busy ? "Saving…" : "Save role")}
      </span>
    </>
  );
  return (
    <form
      id={roleEditorFormId}
      className="space-y-6"
      onSubmit={async (e) => {
        e.preventDefault();
        if (writeBlocked) return;
        setError("");
        if (
          draft.grants.some(
            (g) => !accessPredicateSchema.safeParse(g.predicate).success,
          )
        ) {
          setError("Complete every record condition before saving.");
          return;
        }
        setBusy(true);
        try {
          await onSave(draft, role?.id);
        } catch (e) {
          reportWriteError(e, "Unable to save role");
        } finally {
          setBusy(false);
        }
      }}
    >
      {headerSaveTarget &&
        createPortal(
          <Button
            type="submit"
            form={roleEditorFormId}
            size="sm"
            disabled={writeBlocked}
            className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
          >
            {saveContent}
          </Button>,
          headerSaveTarget,
        )}
      {unavailable && (
        <p role="alert">
          {t(
            "This role was removed. Your draft is preserved but cannot be saved.",
          )}
        </p>
      )}
      {stale && !unavailable && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
        >
          <p>{t("Permissions changed elsewhere. Reload before saving.")}</p>
          {(onReload || revision !== draft.expectedRevision) && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy || reloading || !online}
              onClick={reloadDraft}
            >
              {t(
                reloading
                  ? "Reloading…"
                  : role
                    ? "Reload and discard draft"
                    : "Reload permissions",
              )}
            </Button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {Object.hasOwn(accessMessages, error)
            ? t(error as keyof typeof accessMessages)
            : error}
        </p>
      )}
      {role?.protected && (
        <p className="text-sm text-muted-foreground">
          {t(
            "This built-in role is protected. Create a custom role to grant additional access.",
          )}
        </p>
      )}
      <fieldset
        disabled={
          busy || reloading || role?.protected || !online || unavailable
        }
        className="space-y-6"
      >
        <div data-access-tour="name" className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="role-name">{t("Role name")}</Label>
            <Input
              id="role-name"
              autoFocus={!role && !unavailable}
              required
              pattern="[a-z][a-z0-9_\-]{0,63}"
              maxLength={64}
              aria-describedby="role-name-help"
              title={t(
                "Start with a lowercase letter; use lowercase letters, numbers, underscores or hyphens.",
              )}
              value={draft.name}
              onChange={(e) =>
                setDraft({ ...draft, name: e.target.value.toLowerCase() })
              }
            />
            <p id="role-name-help" className="text-xs text-muted-foreground">
              {t(
                "Start with a lowercase letter; use lowercase letters, numbers, underscores or hyphens.",
              )}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="role-label">{t("Display name")}</Label>
            <Input
              id="role-label"
              required
              value={draft.label}
              onChange={(e) => setDraft({ ...draft, label: e.target.value })}
            />
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="role-description">{t("Description")}</Label>
          <Input
            id="role-description"
            value={draft.description}
            onChange={(e) =>
              setDraft({ ...draft, description: e.target.value })
            }
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
          />
          {t("Role enabled")}
        </label>
        <div>
          <h2 data-access-tour="actions" className="text-lg font-semibold">
            {t("Pages and data permissions")}
          </h2>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">
            {t("Choose resources")}
          </p>
          {catalog.length > 1 && (
            <Input
              type="search"
              className="my-3"
              aria-label={t("Find a resource or action")}
              placeholder={t("Find a resource or action")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.preventDefault();
              }}
            />
          )}
          {catalog.length > 1 && !catalog.some(matches) && (
            <p role="status">{t("No matching access")}</p>
          )}
          {catalog.length === 0 && (
            <p className="mt-4 text-sm text-muted-foreground">
              {t("No collections are available in this scope.")}
            </p>
          )}
          {catalog.map((entry) => {
            const grants = draft.grants.filter(
              (g) => g.resource === entry.resource,
            );
            const editor = (
              <GrantEditor
                key={entry.resource}
                entry={entry}
                grants={grants}
                onChange={(grants) =>
                  setDraft({
                    ...draft,
                    grants: [
                      ...draft.grants.filter(
                        (g) => g.resource !== entry.resource,
                      ),
                      ...grants,
                    ],
                  })
                }
              />
            );
            if (catalog.length === 1) return editor;
            return (
              <details
                key={entry.resource}
                hidden={!matches(entry)}
                className="border-t"
              >
                <summary className="cursor-pointer py-3 text-sm">
                  <span className="font-medium">{entry.label}</span>
                  <span className="ml-2 text-xs text-muted-foreground">
                    {entry.resource.startsWith("page:")
                      ? t("Page")
                      : entry.resource.startsWith("collection:")
                        ? t("Data")
                        : t("Resource")}{" "}
                    ·{" "}
                    {grants.length
                      ? grants.length + " " + t("actions")
                      : t("No access selected")}
                  </span>
                </summary>
                {editor}
              </details>
            );
          })}
        </div>
        {!role?.protected && (
          <Button
            type="submit"
            disabled={writeBlocked}
            className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
          >
            {saveContent}
          </Button>
        )}
      </fieldset>
      {role && !role.protected && onDelete && (
        <div className="space-y-2 border-t pt-4">
          {confirmDelete && (
            <p className="text-sm">
              {t(
                "Deleting this role removes its assignments. The user's other roles remain in effect.",
              )}
            </p>
          )}
          <Button
            type="button"
            variant="destructive"
            className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
            disabled={writeBlocked}
            onClick={async () => {
              if (writeBlocked) return;
              if (!confirmDelete) {
                setConfirmDelete(true);
                return;
              }
              setError("");
              setBusy(true);
              try {
                await onDelete(role.id, draft.expectedRevision);
              } catch (e) {
                reportWriteError(e, "Unable to delete role");
              } finally {
                setBusy(false);
              }
            }}
          >
            <Trash2 aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">
              {confirmDelete ? t("Confirm delete role") : t("Delete role")}
            </span>
          </Button>
          {confirmDelete && (
            <Button
              type="button"
              variant="ghost"
              className="max-sm:size-11 max-sm:p-0 max-sm:has-[>svg]:px-0"
              onClick={() => setConfirmDelete(false)}
            >
              <X aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">
                {t("Cancel deletion")}
              </span>
            </Button>
          )}
        </div>
      )}
      {!online && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("Connect to the internet to change permissions.")}
        </p>
      )}
    </form>
  );
}
