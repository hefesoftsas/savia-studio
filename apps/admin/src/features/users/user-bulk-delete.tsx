import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { LoaderCircle, Trash2, X } from "lucide-react";
import {
  useCanAccess,
  useDataProvider,
  useGetIdentity,
  useListContext,
  useNotify,
  useTranslate,
} from "ra-core";
import type { UserRecord } from "@/api/identity-user-data-provider";
import { getSessionReadsPaused } from "@/auth/logout-progress";
import { getSessionGeneration } from "@/auth/session-scope";
import { IconButtonWithTooltip } from "@/components/admin/icon-button-with-tooltip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useMessages } from "@/i18n/core";
import { adminShellMessages } from "@/i18n/locales/admin-shell";
import { settingsMessages } from "@/i18n/locales/settings";
import { shellUiMessages } from "@/i18n/locales/shell-ui";
import { deleteUserErrorMessage } from "./user-delete-errors";

function SelectionCheckbox({
  label,
  checked,
  disabled,
  onChange,
  page = false,
  mixed = false,
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
  page?: boolean;
  mixed?: boolean;
}) {
  return (
    <label
      className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2 has-disabled:cursor-not-allowed"
      onClick={(event) => event.stopPropagation()}
    >
      <input
        type="checkbox"
        aria-label={label}
        className="size-5 shrink-0 cursor-pointer accent-primary focus-visible:ring-ring/50 focus-visible:ring-[3px] disabled:cursor-not-allowed"
        disabled={disabled}
        ref={(input) => {
          if (input) input.indeterminate = mixed;
        }}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      {page && <span className="user-select-page">{label}</span>}
    </label>
  );
}

// Keep destructive selections local to the current result page. The generic
// table selection persists across filters and its deleteMany is unsupported.
export function useUserSelection() {
  const translate = useTranslate();
  const t = useMessages(adminShellMessages);
  const { data, filterValues, page, perPage, sort, isPlaceholderData } =
    useListContext<UserRecord>();
  const { canAccess } = useCanAccess({ resource: "users", action: "delete" });
  const { data: identity } = useGetIdentity();
  const [ids, setIds] = useState<string[]>([]);
  const enabled = canAccess && identity?.id != null;
  const scope = JSON.stringify([
    identity?.id,
    filterValues,
    page,
    perPage,
    sort,
  ]);
  useEffect(() => setIds([]), [scope, enabled]);

  const eligible = (data ?? []).filter((user) => user.id !== identity?.id);
  const isSelected = (user: UserRecord) =>
    user.id !== identity?.id && ids.includes(user.id);
  const selected = eligible.filter(isSelected);
  const all = eligible.length > 0 && selected.length === eligible.length;
  return {
    enabled,
    isSelected,
    pageCheckbox: (
      <SelectionCheckbox
        page
        label={translate("savia.users.bulkDelete.selectPage")}
        checked={all}
        mixed={!all && selected.length > 0}
        disabled={!!isPlaceholderData || eligible.length === 0}
        onChange={(checked) =>
          setIds(checked ? eligible.map((user) => user.id) : [])
        }
      />
    ),
    rowCheckbox: (user: UserRecord) => (
      <SelectionCheckbox
        label={t("Select %{name}", { name: user.email || user.displayName })}
        checked={isSelected(user)}
        disabled={!!isPlaceholderData || user.id === identity?.id}
        onChange={(checked) =>
          setIds((current) =>
            checked
              ? [...current, user.id]
              : current.filter((id) => id !== user.id),
          )
        }
      />
    ),
    actions: enabled && (
      <UserBulkDelete
        users={isPlaceholderData ? [] : selected}
        onSelect={setIds}
      />
    ),
  };
}

type Failure = { user: UserRecord; message: keyof typeof settingsMessages };
type Deletion = {
  users: UserRecord[];
  processed?: number;
  failures?: Failure[];
};

function UserBulkDelete({
  users,
  onSelect,
}: {
  users: UserRecord[];
  onSelect: (ids: string[]) => void;
}) {
  const translate = useTranslate();
  const admin = useMessages(adminShellMessages);
  const shell = useMessages(shellUiMessages);
  const t = useMessages(settingsMessages);
  const provider = useDataProvider();
  const notify = useNotify();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<Deletion | null>(null);
  const running = useRef<Deletion | null>(null);
  const busy = dialog?.processed != null;
  const failures = dialog?.failures;

  useEffect(() => {
    const clear = () => {
      running.current = null;
      onSelect([]);
      setDialog(null);
    };
    window.addEventListener("savia:active-tenant-changed", clear);
    window.addEventListener("savia:principal-changed", clear);
    return () => {
      running.current = null;
      window.removeEventListener("savia:active-tenant-changed", clear);
      window.removeEventListener("savia:principal-changed", clear);
    };
  }, [onSelect]);

  // A realtime update can change the visible page while the confirmation is open.
  const changed =
    dialog &&
    !busy &&
    !failures &&
    (users.length !== dialog.users.length ||
      dialog.users.some(
        (target) =>
          !users.some(
            (user) => user.id === target.id && user.email === target.email,
          ),
      ));
  useEffect(() => {
    if (changed) setDialog(null);
  }, [changed]);

  const confirm = async () => {
    if (!dialog || running.current || failures || changed) return;
    running.current = dialog;
    const generation = getSessionGeneration();
    const errors: Failure[] = [];
    // Serialize per-user commands so each server guard sees the preceding
    // deletion, including any account disabled pending Auth cleanup.
    for (const [index, user] of dialog.users.entries()) {
      if (
        running.current !== dialog ||
        generation !== getSessionGeneration() ||
        getSessionReadsPaused()
      )
        break;
      setDialog({ users: dialog.users, processed: index });
      try {
        await provider.delete("users", { id: user.id, previousData: user });
      } catch (error) {
        errors.push({ user, message: deleteUserErrorMessage(error) });
      }
    }
    void queryClient.invalidateQueries({ queryKey: ["users"] });
    void queryClient.invalidateQueries({ queryKey: ["tenant-user-capacity"] });
    if (running.current !== dialog) return;
    running.current = null;
    if (generation !== getSessionGeneration() || getSessionReadsPaused()) {
      setDialog(null);
      onSelect([]);
      return;
    }
    onSelect(errors.map(({ user }) => user.id));
    if (errors.length > 0) {
      setDialog({ users: dialog.users, failures: errors });
    } else {
      setDialog(null);
      notify(
        translate("savia.users.bulkDelete.success", {
          smart_count: dialog.users.length,
        }),
        { type: "success" },
      );
    }
  };

  const action = (count: number) =>
    translate("savia.users.bulkDelete.action", { smart_count: count });
  const close = () => {
    if (!running.current) setDialog(null);
  };
  return (
    <Dialog
      open={!!dialog}
      onOpenChange={(open) => {
        if (open) setDialog({ users });
        else close();
      }}
    >
      {users.length > 0 && (
        <div className="sticky bottom-2 z-10 mx-auto mt-2 flex w-fit max-w-full items-center gap-2 rounded-lg border bg-background p-1.5 shadow-md">
          <IconButtonWithTooltip
            label={admin("Clear selection")}
            onClick={() => onSelect([])}
            className="size-11"
          >
            <X aria-hidden />
          </IconButtonWithTooltip>
          <DialogTrigger asChild>
            <Button type="button" variant="destructive" className="min-h-11">
              <Trash2 aria-hidden />
              {action(users.length)}
            </Button>
          </DialogTrigger>
        </div>
      )}
      {dialog && (
        <DialogContent
          className="user-bulk-confirmation max-h-[90dvh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-md"
          closeDisabled={busy}
          aria-busy={busy}
        >
          <DialogHeader className="min-w-0 pr-6 text-left">
            <DialogTitle aria-live="polite">
              {failures
                ? translate("savia.users.bulkDelete.result", {
                    deleted: dialog.users.length - failures.length,
                    smart_count: dialog.users.length,
                  })
                : action(dialog.users.length)}
            </DialogTitle>
            <DialogDescription>
              {failures
                ? translate("savia.users.bulkDelete.failed", {
                    smart_count: failures.length,
                  })
                : translate("savia.users.bulkDelete.warning")}
            </DialogDescription>
          </DialogHeader>
          <ul className="max-h-[45dvh] min-w-0 divide-y overflow-y-auto text-sm">
            {(
              failures ?? dialog.users.map((user) => ({ user, message: null }))
            ).map(({ user, message }) => (
              <li
                key={user.id}
                className="wrap-anywhere py-2 first:pt-0 last:pb-0"
              >
                <p className="font-medium">{user.displayName}</p>
                <p className="text-muted-foreground">{user.email}</p>
                {message && (
                  <p className="mt-1 text-destructive">{t(message)}</p>
                )}
              </li>
            ))}
          </ul>
          <DialogFooter>
            {failures ? (
              <Button type="button" onClick={close}>
                {shell("Close")}
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  disabled={busy}
                  onClick={close}
                >
                  {translate("ra.action.cancel")}
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  className="min-h-11"
                  disabled={busy}
                  onClick={confirm}
                >
                  {busy ? (
                    <LoaderCircle
                      className="animate-spin motion-reduce:animate-none"
                      aria-hidden
                    />
                  ) : (
                    <Trash2 aria-hidden />
                  )}
                  <span aria-live="polite">
                    {dialog.processed != null
                      ? translate("savia.users.bulkDelete.progress", {
                          current: dialog.processed + 1,
                          total: dialog.users.length,
                        })
                      : translate("ra.action.delete")}
                  </span>
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
