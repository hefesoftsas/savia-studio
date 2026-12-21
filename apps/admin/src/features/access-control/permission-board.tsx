import { useState } from "react";
import { GripVertical, Plus, X, ShieldCheck } from "lucide-react";
import { protectedAccessFields } from "@savia/studio-shared/access-control";
import type {
  AccessRole,
  AccessCatalog,
  RoleInput,
} from "@/api/access-control-client";
import { useMessages } from "@/i18n/core";
import { accessMessages } from "@/i18n/locales/access";
import { Input } from "@/components/ui/input";

type Grant = RoleInput["grants"][number];
export function allowedFields(
  entry: AccessCatalog[number],
  action: Grant["action"],
) {
  if (action === "delete" || action === "restore") return [];
  return entry.fields.filter(
    (f) =>
      !["create", "update", "import"].includes(action) ||
      !protectedAccessFields.has(f),
  );
}

export function PermissionBoard({
  roles,
  catalog,
  selection,
  grants,
  onRoles,
  onGrants,
  locked,
  limit,
  user,
}: {
  roles: AccessRole[];
  catalog: AccessCatalog;
  selection: string[];
  grants: Grant[];
  onRoles: (ids: string[]) => void;
  onGrants: (items: Grant[]) => void;
  locked: boolean;
  limit: boolean;
  user: string;
}) {
  const t = useMessages(accessMessages);
  const [filter, setFilter] = useState("");
  const [drag, setDrag] = useState<string>();
  const [over, setOver] = useState(false);
  const query = filter.trim().toLocaleLowerCase();
  const matches = (label: string) => label.toLocaleLowerCase().includes(query);
  const resources = catalog.filter((r) => !r.restricted && r.actions.length);
  const name = (r: AccessCatalog[number]) =>
    (r.resource.startsWith("page:") ? t("Page access") : t("Record access")) +
    " · " +
    r.label;
  const grantKey = (g: Grant) => g.resource + ":" + g.action;
  const items = [
    ...roles.map((role) => ({
      key: "role:" + role.id,
      title: role.label,
      role,
      grant: undefined,
      entry: undefined,
    })),
    ...resources.flatMap((entry) =>
      entry.actions.map((action) => ({
        key: entry.resource + ":" + action,
        title: name(entry) + " · " + t(action),
        role: undefined,
        entry,
        grant: {
          resource: entry.resource,
          action,
          fields: [],
          predicate: { all: true },
        } as Grant,
      })),
    ),
  ];
  type Item = (typeof items)[number];
  function assigned(item: Item) {
    return item.role
      ? selection.includes(item.role.id)
      : grants.some((g) => grantKey(g) === item.key);
  }
  function blocked(item: Item) {
    return (
      locked ||
      (!assigned(item) &&
        (item.role
          ? !item.role.enabled || limit
          : grants.length >= 200 || (!grants.length && limit)))
    );
  }
  function move(item: Item, add: boolean) {
    if (blocked(item) || assigned(item) === add) return;
    if (item.role)
      onRoles(
        add
          ? [...selection, item.role.id]
          : selection.filter((id) => id !== item.role?.id),
      );
    else
      onGrants(
        add
          ? [...grants, item.grant]
          : grants.filter((g) => grantKey(g) !== item.key),
      );
    setDrag(undefined);
    setOver(false);
  }
  function row(item: Item) {
    const checked = assigned(item),
      disabled = blocked(item);
    const grouped = item.entry?.resource.startsWith("collection:");
    return (
      <div
        key={item.key}
        className={
          grouped
            ? "min-w-0 rounded-md bg-muted/50"
            : "rounded-lg border bg-background"
        }
      >
        <label
          draggable={!disabled}
          onDragStart={(e) => {
            if (disabled) {
              e.preventDefault();
              return;
            }
            e.dataTransfer.setData("application/x-savia-access", item.key);
            e.dataTransfer.effectAllowed = "move";
            setDrag(item.key);
          }}
          onDragEnd={() => {
            setDrag(undefined);
            setOver(false);
          }}
          className="relative flex cursor-grab select-none items-center gap-2 rounded-lg p-2 text-sm hover:bg-muted has-[:focus-visible]:ring-2 has-[:disabled]:opacity-50"
        >
          <input
            type="checkbox"
            className="pointer-events-none sr-only"
            aria-label={item.title}
            disabled={disabled}
            checked={checked}
            onChange={() => move(item, !checked)}
          />
          <GripVertical
            aria-hidden
            className="pointer-events-none size-4 shrink-0 cursor-grab text-muted-foreground"
          />
          <span className="pointer-events-none min-w-0 flex-1 break-words">
            {grouped && item.grant ? t(item.grant.action) : item.title}
            {item.role && !item.role.enabled && t(" (disabled)")}
          </span>
          {checked ? (
            <X aria-hidden className="size-4 shrink-0" />
          ) : (
            <Plus aria-hidden className="size-4 shrink-0 text-primary" />
          )}
        </label>
        {item.role?.grants?.length ? (
          <details className="px-3 pb-2 text-xs">
            <summary className="cursor-pointer text-primary">
              {t("Permissions")} · {item.role.grants.length}
            </summary>
            {item.role.grants.map((g) => (
              <p key={g.id} className="mt-1 break-words">
                {catalog.find((r) => r.resource === g.resource)?.label ??
                  g.resource}{" "}
                · {t(g.action)}
              </p>
            ))}
          </details>
        ) : null}
      </div>
    );
  }

  function fieldPermissions(entry: AccessCatalog[number]) {
    const columns = grants
      .filter((g) => g.resource === entry.resource)
      .map((grant) => ({ grant, fields: allowedFields(entry, grant.action) }))
      .filter((c) => c.fields.length);
    if (!columns.length) return null;
    function update(grant: Grant, fields: string[]) {
      if (!locked)
        onGrants(grants.map((g) => (g === grant ? { ...g, fields } : g)));
    }
    return (
      <div className="max-h-64 overflow-auto rounded-md border">
        <table
          className="w-full text-xs"
          aria-label={entry.label + " · " + t("Allowed fields")}
        >
          <thead className="sticky top-0 z-10 bg-muted">
            <tr>
              <th className="sticky left-0 bg-muted px-2 text-left font-medium">
                {t("Fields")}
              </th>
              {columns.map(({ grant, fields }) => (
                <th
                  key={grant.action}
                  scope="col"
                  className="px-2 py-1 text-center font-medium"
                >
                  {t(grant.action)}
                  <span className="block text-muted-foreground tabular-nums">
                    {grant.fields.length}/{fields.length}
                  </span>
                </th>
              ))}
            </tr>
            <tr className="border-t">
              <th className="sticky left-0 bg-muted px-2 text-left font-medium">
                {t("All fields")}
              </th>
              {columns.map(({ grant, fields }) => (
                <td key={grant.action}>
                  <label className="grid min-h-8 cursor-pointer place-items-center">
                    <input
                      type="checkbox"
                      disabled={locked}
                      className="size-4 accent-primary"
                      aria-label={[
                        entry.label,
                        t(grant.action),
                        t("All fields"),
                      ].join(" · ")}
                      checked={fields.every((f) => grant.fields.includes(f))}
                      ref={(el) => {
                        if (el)
                          el.indeterminate =
                            grant.fields.length > 0 &&
                            grant.fields.length < fields.length;
                      }}
                      onChange={(e) =>
                        update(grant, e.target.checked ? fields : [])
                      }
                    />
                  </label>
                </td>
              ))}
            </tr>
          </thead>
          <tbody>
            {entry.fields
              .filter((f) => columns.some((c) => c.fields.includes(f)))
              .map((field) => (
                <tr key={field} className="border-t hover:bg-muted/40">
                  <th
                    scope="row"
                    title={field}
                    className="sticky left-0 max-w-32 break-words bg-background px-2 text-left font-normal"
                  >
                    {field}
                  </th>
                  {columns.map(({ grant, fields }) => (
                    <td className="text-center" key={grant.action}>
                      {fields.includes(field) ? (
                        <label className="grid min-h-8 cursor-pointer place-items-center">
                          <input
                            type="checkbox"
                            disabled={locked}
                            className="size-4 accent-primary"
                            aria-label={[
                              entry.label,
                              t(grant.action),
                              field,
                            ].join(" · ")}
                            checked={grant.fields.includes(field)}
                            onChange={(e) =>
                              update(
                                grant,
                                e.target.checked
                                  ? [...grant.fields, field]
                                  : grant.fields.filter((f) => f !== field),
                              )
                            }
                          />
                        </label>
                      ) : (
                        "—"
                      )}
                    </td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    );
  }
  function resourceGroup(
    entry: AccessCatalog[number],
    list: Item[],
    target: boolean,
  ) {
    const group = list.filter((i) => i.entry === entry);
    if (!group.length) return null;
    if (!entry.resource.startsWith("collection:")) return group.map(row);
    const actions = (
      <div
        className="grid gap-1"
        style={{
          gridTemplateColumns:
            "repeat(auto-fit, minmax(min(100%, 8.5rem), 1fr))",
        }}
      >
        {group.map(row)}
      </div>
    );
    if (target)
      return (
        <section
          key={entry.resource}
          className="space-y-2 rounded-lg border bg-background p-2"
        >
          <h4 className="text-sm font-semibold">{entry.label}</h4>
          <p className="text-xs text-muted-foreground">
            {t("Record access")} · {t("All records")}
          </p>
          {actions}
          {fieldPermissions(entry)}
        </section>
      );
    return (
      <details key={entry.resource} open={!!query} className="space-y-1">
        <summary className="cursor-pointer rounded-md bg-muted/60 p-2 text-sm font-medium">
          {name(entry)}
        </summary>
        {actions}
      </details>
    );
  }
  const available = items.filter((i) => !assigned(i) && matches(i.title));
  const chosen = items.filter(assigned);
  return (
    <div>
      <p className="mb-3 text-sm text-muted-foreground">
        {t("Drag access to the user or use +. Remove it with ×.")}
      </p>
      <div className="flex w-full min-w-0 flex-wrap items-start gap-3">
        {[false, true].map((target) => {
          const moving = items.find((i) => i.key === drag);
          const accepts =
            moving && !blocked(moving) && assigned(moving) !== target;
          return (
            <section
              key={String(target)}
              aria-label={target ? t("Selected access") : t("Available access")}
              onDragOver={(e) => {
                if (accepts) {
                  e.preventDefault();
                  setOver(true);
                }
              }}
              onDragLeave={(e) => {
                if (
                  !(e.relatedTarget instanceof Node) ||
                  !e.currentTarget.contains(e.relatedTarget)
                )
                  setOver(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (
                  accepts &&
                  e.dataTransfer.getData("application/x-savia-access") ===
                    moving.key
                )
                  move(moving, target);
                setDrag(undefined);
                setOver(false);
              }}
              style={{ flex: "1 1 15rem", minWidth: 0 }}
              className={`min-w-0 self-start space-y-3 rounded-xl border p-3 ${target ? "bg-primary/5" : ""} ${accepts && over ? "ring-2 ring-primary" : ""}`}
            >
              <h3
                data-access-tour={target ? "selected" : "available"}
                className="flex items-center gap-2 text-sm font-semibold"
              >
                {target ? (
                  <>
                    <ShieldCheck className="size-4 shrink-0 text-primary" />
                    <span className="truncate">{user}</span>
                    <span className="ml-auto rounded-full bg-background px-2 text-xs tabular-nums">
                      {chosen.length}
                    </span>
                  </>
                ) : (
                  t("Available access")
                )}
              </h3>
              {target ? (
                <div
                  className="space-y-2 overflow-auto"
                  style={{ maxHeight: "min(26rem, 55dvh)" }}
                >
                  {chosen.filter((i) => i.role).map(row)}
                  {resources.map((entry) => resourceGroup(entry, chosen, true))}
                  {!chosen.length && (
                    <p className="rounded-lg border border-dashed border-primary/40 px-3 py-7 text-center text-sm text-muted-foreground">
                      {t("Drop roles or permissions here")}
                    </p>
                  )}
                </div>
              ) : (
                <>
                  <Input
                    type="search"
                    value={filter}
                    placeholder={t("Find a role or permission")}
                    aria-label={t("Find a role or permission")}
                    onChange={(e) => setFilter(e.target.value)}
                  />
                  <div className="max-h-80 space-y-2 overflow-auto p-1">
                    {available.filter((i) => i.role).map(row)}
                    {resources.map((entry) =>
                      resourceGroup(entry, available, false),
                    )}
                    {!available.length && (
                      <p className="text-sm text-muted-foreground">
                        {t("No matching access")}
                      </p>
                    )}
                  </div>
                </>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
