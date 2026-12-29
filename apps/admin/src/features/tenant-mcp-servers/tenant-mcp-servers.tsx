import { mcpHandlePattern } from "@savia/tenant-host/mcp-address";
import {
  mcpToolAliasIssue,
  mcpToolAliasName,
} from "@savia/studio-shared/mcp-tool-alias";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, ChevronRight, Copy, Plus, Server } from "lucide-react";
import { ApiClientError, type ApiClient } from "@/api/api-client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAppLocale, useMessages } from "@/i18n/core";
import { tenantMcpMessages } from "./messages";
import {
  displayGroup,
  operationSummary,
  operationTitle,
  searchText,
} from "./operation-labels";
import {
  TenantMcpServersClient,
  type TenantMcpOperation,
  type TenantMcpServer,
  type TenantMcpServerInput,
  type TenantMcpServers,
} from "./tenant-mcp-servers-client";

type Editor = TenantMcpServerInput & {
  context: object;
  id?: string;
  preset: string;
  access: TenantMcpServer["access"];
  handle: string;
  toolAliases: Record<string, string>;
  hadToolAliases: boolean;
};

function selectedToolAliases(
  aliases: Record<string, string>,
  operations: string[],
) {
  return Object.fromEntries(
    operations.flatMap((id) => {
      const value = Object.hasOwn(aliases, id) ? aliases[id].trim() : "";
      return value ? [[id, value]] : [];
    }),
  );
}

export function TenantMcpServersPanel({
  api,
  tenantId,
}: {
  api: ApiClient;
  tenantId: number;
}) {
  const client = useMemo(
    () => new TenantMcpServersClient(api, tenantId),
    [api, tenantId],
  );
  const [attempt, setAttempt] = useState(0);
  const context = useMemo(() => ({}), [client, attempt]);
  const contextRef = useRef(context);
  contextRef.current = context;
  const [result, setResult] = useState<{
    context: object;
    data: TenantMcpServers;
  } | null>(null);
  const [error, setError] = useState<{
    context: object;
    kind: "operation" | "copy" | "stale";
  } | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [busyContext, setBusyContext] = useState<object | null>(null);
  const inFlight = useRef<object | null>(null);
  const [copied, setCopied] = useState<{ context: object; id: string } | null>(
    null,
  );
  const t = useMessages(tenantMcpMessages);
  const id = useId();

  useEffect(() => {
    let active = true;
    setResult(null);
    setError(null);
    setEditor(null);
    setCopied(null);
    setBusyContext(null);
    void client.list().then(
      (data) => {
        if (active) setResult({ context, data });
      },
      () => {
        if (active) setError({ context, kind: "operation" });
      },
    );
    return () => {
      active = false;
    };
  }, [client, context]);

  const data = result?.context === context ? result.data : null;
  const draft = editor?.context === context ? editor : null;
  const currentError = error?.context === context ? error.kind : null;
  const busy = busyContext === context;
  const anonymous = draft?.access === "public";
  const available = useMemo(
    () =>
      data?.operations.filter((op) => !anonymous || (op.public && !op.write)) ??
      [],
    [data, anonymous],
  );
  const presets = useMemo(() => {
    const eligible = new Set(available.map((op) => op.id));
    return (
      data?.presets
        .filter(
          (preset) =>
            preset.operations.length > 0 &&
            preset.operations.every((op) => eligible.has(op)),
        )
        .map((preset) => ({
          ...preset,
          name: displayGroup(preset.name, preset.plugin, t),
        })) ?? []
    );
  }, [available, data, t]);
  const validHandle = !draft?.handle || mcpHandlePattern.test(draft.handle);
  const availableById = useMemo(
    () => new Map(available.map((operation) => [operation.id, operation])),
    [available],
  );
  const toolAliases = draft
    ? selectedToolAliases(draft.toolAliases, draft.operations)
    : {};
  const aliasIssue = draft
    ? mcpToolAliasIssue(
        toolAliases,
        draft.operations.map((id) => availableById.get(id) ?? { id, name: id }),
      )
    : undefined;
  const canSave = Boolean(
    draft &&
    validHandle &&
    !aliasIssue &&
    draft.name.trim() &&
    (!draft.enabled ||
      (draft.operations.length &&
        draft.operations.every((key) => availableById.has(key)))),
  );

  async function run(action: () => Promise<unknown>) {
    if (inFlight.current === context) return;
    inFlight.current = context;
    setBusyContext(context);
    setError(null);
    try {
      await action();
      if (contextRef.current !== context) return;
      // Reload the canonical URL and current tool catalogue after each change.
      setEditor(null);
      setAttempt((value) => value + 1);
    } catch (error) {
      if (contextRef.current === context) {
        const stale =
          error instanceof ApiClientError &&
          (error.status === 409 || error.status === 412);
        setError({ context, kind: stale ? "stale" : "operation" });
      }
    } finally {
      if (inFlight.current === context) {
        inFlight.current = null;
        if (contextRef.current === context) setBusyContext(null);
      }
    }
  }

  function edit(server?: TenantMcpServer) {
    setEditor({
      context,
      id: server?.id,
      access: server?.access ?? "oauth",
      handle: server?.handle ?? "",
      revision: server?.revision,
      name: server?.name ?? "",
      enabled: server?.enabled ?? true,
      operations: server?.operations.slice() ?? [],
      toolAliases: { ...server?.toolAliases },
      hadToolAliases: Object.keys(server?.toolAliases ?? {}).length > 0,
      preset: "",
    });
    setError(null);
  }

  function updateDraft(patch: Partial<Editor>) {
    setEditor((current) =>
      current?.context === context ? { ...current, ...patch } : current,
    );
  }

  function save() {
    if (!draft || !canSave) return;
    const input: TenantMcpServerInput = {
      name: draft.name.trim(),
      ...(draft.id
        ? { revision: draft.revision }
        : { access: draft.access, handle: draft.handle }),
      enabled: draft.enabled,
      operations: draft.operations,
      ...(draft.hadToolAliases || Object.keys(toolAliases).length
        ? { toolAliases }
        : {}),
    };
    void run(() =>
      draft.id ? client.update(draft.id, input) : client.create(input),
    );
  }

  async function copy(server: TenantMcpServer, config = false) {
    setError(null);
    try {
      const text = config ? antigravityConfig(server) : server.url;
      await navigator.clipboard.writeText(text);
      if (contextRef.current === context)
        setCopied({ context, id: config ? "config:" + server.id : server.id });
    } catch {
      if (contextRef.current === context) setError({ context, kind: "copy" });
    }
  }

  return (
    <section className="grid min-w-0 gap-6" aria-label={t("MCP servers")}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid gap-2">
          <h2 className="text-lg font-semibold">{t("MCP servers")}</h2>
          <p className="max-w-prose text-sm text-muted-foreground">
            {t("Manage remote MCP servers and the tools they expose.")}
          </p>
        </div>
        {data && !draft && (
          <Button type="button" disabled={busy} onClick={() => edit()}>
            <Plus aria-hidden="true" />
            {t("New server")}
          </Button>
        )}
      </header>
      {currentError && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 text-sm text-destructive"
        >
          <p>
            {currentError === "copy"
              ? t("Could not copy the URL. Select and copy it manually.")
              : currentError === "stale"
                ? t("Server changed")
                : t("Could not complete the operation.")}
          </p>
          {(!data || currentError === "stale") && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setAttempt((value) => value + 1)}
            >
              {currentError === "stale" ? t("Reload servers") : t("Retry")}
            </Button>
          )}
        </div>
      )}
      {!data && !currentError && <p role="status">{t("Loading")}</p>}
      {data && (
        <>
          {draft && (
            <section
              className="grid gap-5 border-y bg-muted/30 p-5 sm:p-6"
              aria-label={draft.id ? t("Edit server") : t("Create server")}
            >
              <h3 className="font-semibold">
                {draft.id ? t("Edit server") : t("Create server")}
              </h3>
              <div className="grid items-start gap-4 sm:grid-cols-2">
                <div className="grid gap-2">
                  <Label htmlFor={`${id}-access`}>{t("Access")}</Label>
                  <select
                    id={`${id}-access`}
                    className="h-11 w-full rounded-md border bg-background px-3 text-sm"
                    value={draft.access}
                    disabled={busy || !!draft.id || tenantId === 0}
                    onChange={(event) =>
                      updateDraft({
                        access:
                          event.target.value === "public" ? "public" : "oauth",
                        preset: "",
                        operations: [],
                        toolAliases: {},
                      })
                    }
                  >
                    <option value="oauth">{t("Savia sign-in (OAuth)")}</option>
                    {tenantId > 0 && (
                      <option value="public">{t("Public (no sign-in)")}</option>
                    )}
                  </select>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor={`${id}-handle`}>
                    {t("URL alias (optional)")}
                  </Label>
                  <Input
                    id={`${id}-handle`}
                    spellCheck={false}
                    autoCapitalize="none"
                    aria-invalid={!validHandle}
                    aria-describedby={`${id}-handle-help`}
                    maxLength={48}
                    value={draft.handle}
                    placeholder="customer-service"
                    className="h-11 font-mono"
                    disabled={busy || !!draft.id}
                    onChange={(event) =>
                      updateDraft({ handle: event.target.value })
                    }
                  />
                  <div
                    id={`${id}-handle-help`}
                    className="text-xs text-muted-foreground"
                  >
                    {validHandle ? (
                      <code className="break-all">
                        /mcp/{draft.handle && draft.handle + "/"}
                        {"{id}"}
                      </code>
                    ) : (
                      <span role="alert" className="text-destructive">
                        {t("Invalid alias")}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <p className="text-sm text-muted-foreground">
                {t("Fixed address")}
              </p>
              {anonymous && (
                <p
                  role="note"
                  className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm"
                >
                  {t("Public notice")}
                </p>
              )}
              {!draft.id && presets.length > 0 && (
                <div className="grid gap-2">
                  <Label htmlFor={`${id}-preset`}>{t("Start from")}</Label>
                  <select
                    id={`${id}-preset`}
                    className="h-11 w-full rounded-md border bg-background px-3 text-sm"
                    value={draft.preset}
                    disabled={busy}
                    onChange={(event) => {
                      const value = event.target.value;
                      const preset =
                        value === "" ? undefined : presets[Number(value)];
                      updateDraft(
                        preset
                          ? {
                              preset: value,
                              name: preset.name.slice(0, 100),
                              operations: preset.operations.slice(),
                              toolAliases: {},
                            }
                          : {
                              preset: value,
                              name: "",
                              operations: [],
                              toolAliases: {},
                            },
                      );
                    }}
                  >
                    <option value="">{t("Custom server")}</option>
                    {presets.map((preset, index) => (
                      <option key={`${preset.plugin}:${index}`} value={index}>
                        {preset.name}
                        {!anonymous &&
                        presets.some(
                          (other) =>
                            other !== preset && other.name === preset.name,
                        )
                          ? " · " +
                            (preset.operations.every((key) =>
                              available.some(
                                (op) => op.id === key && op.public,
                              ),
                            )
                              ? t("Public tool")
                              : t("Savia sign-in (OAuth)"))
                          : ""}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="grid gap-2">
                <Label htmlFor={`${id}-name`}>{t("Server name")}</Label>
                <Input
                  id={`${id}-name`}
                  maxLength={100}
                  value={draft.name}
                  disabled={busy}
                  onChange={(event) =>
                    updateDraft({ name: event.target.value })
                  }
                />
              </div>
              <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={draft.enabled}
                  disabled={busy}
                  onChange={(event) =>
                    updateDraft({ enabled: event.target.checked })
                  }
                />
                {t("Enabled")}
              </label>
              <OperationPicker
                key={draft.access}
                anonymous={anonymous}
                operations={available}
                selected={draft.operations}
                toolAliases={draft.toolAliases}
                aliasIssue={aliasIssue}
                disabled={busy}
                onChange={(operations) => updateDraft({ operations })}
                onAliasChange={(id, value) =>
                  updateDraft({
                    toolAliases: { ...draft.toolAliases, [id]: value },
                  })
                }
              />
              {aliasIssue && (
                <p role="alert" className="text-sm text-destructive">
                  {t("Review tool names")}
                </p>
              )}
              {draft.enabled && !draft.operations.length && (
                <p className="text-sm text-muted-foreground">
                  {t("Select at least one tool to enable the server.")}
                </p>
              )}
              <div className="flex flex-wrap gap-3 border-t pt-4">
                <Button
                  type="button"
                  disabled={busy || !canSave}
                  onClick={save}
                >
                  {busy
                    ? t("Loading")
                    : draft.id
                      ? t("Save")
                      : t("Create server")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setEditor(null)}
                >
                  {t("Cancel")}
                </Button>
              </div>
            </section>
          )}
          {data.servers.length === 0 ? (
            !draft && (
              <div className="grid justify-items-center gap-2 border-y py-12 text-center">
                <Server
                  className="mb-2 size-6 text-muted-foreground"
                  aria-hidden="true"
                />
                <h3 className="font-medium">{t("No servers yet.")}</h3>
                <p className="max-w-prose text-sm text-muted-foreground">
                  {t(
                    "Create a server to connect an MCP client to this tenant.",
                  )}
                </p>
              </div>
            )
          ) : (
            <ul className="divide-y border-y">
              {data.servers.map((server) => (
                <li key={server.id} className="grid gap-4 py-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="break-words font-medium">{server.name}</h3>
                    <Badge variant={server.enabled ? "secondary" : "outline"}>
                      {server.enabled ? t("Enabled") : t("Disabled")}
                    </Badge>
                    <Badge variant="outline">
                      {server.access === "public"
                        ? t("Public (no sign-in)")
                        : t("Savia sign-in (OAuth)")}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {t("%{count} selected", {
                        count: server.operations.length,
                      })}
                    </span>
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor={`${id}-url-${server.id}`}>
                      {t("Server URL")}
                    </Label>
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        id={`${id}-url-${server.id}`}
                        readOnly
                        value={server.url}
                        className="min-w-0 flex-1 font-mono text-xs"
                        onFocus={(event) => event.target.select()}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        aria-label={`${t("Copy")} ${server.name}`}
                        onClick={() => void copy(server)}
                      >
                        {copied?.context === context &&
                        copied.id === server.id ? (
                          <Check aria-hidden="true" />
                        ) : (
                          <Copy aria-hidden="true" />
                        )}
                        {copied?.context === context && copied.id === server.id
                          ? t("Copied")
                          : t("Copy")}
                      </Button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy || !!draft}
                      aria-label={`${t("Edit")} ${server.name}`}
                      onClick={() => edit(server)}
                    >
                      {t("Edit")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={
                        busy ||
                        !!draft ||
                        (!server.enabled && !server.operations.length)
                      }
                      aria-label={`${server.enabled ? t("Disable") : t("Enable")} ${server.name}`}
                      onClick={() =>
                        void run(() =>
                          client.update(server.id, {
                            name: server.name,
                            revision: server.revision,
                            enabled: !server.enabled,
                            operations: server.operations,
                          }),
                        )
                      }
                    >
                      {server.enabled ? t("Disable") : t("Enable")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy || !!draft}
                      aria-label={`${t("Delete")} ${server.name}`}
                      onClick={() => {
                        if (
                          window.confirm(
                            t("Delete server confirmation", {
                              name: server.name,
                            }),
                          )
                        )
                          void run(() =>
                            client.delete(server.id, server.revision),
                          );
                      }}
                    >
                      {t("Delete")}
                    </Button>
                  </div>
                  <details className="min-w-0 text-sm">
                    <summary className="cursor-pointer font-medium">
                      {t("Connect a client")}
                    </summary>
                    <ConnectionGuide
                      server={server}
                      copied={
                        copied?.context === context &&
                        copied.id === "config:" + server.id
                      }
                      copy={() => void copy(server, true)}
                    />
                  </details>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function OperationPicker({
  anonymous,
  operations,
  selected,
  toolAliases,
  aliasIssue,
  disabled,
  onChange,
  onAliasChange,
}: {
  anonymous: boolean;
  operations: TenantMcpOperation[];
  selected: string[];
  toolAliases: Record<string, string>;
  aliasIssue: ReturnType<typeof mcpToolAliasIssue>;
  disabled: boolean;
  onChange: (selected: string[]) => void;
  onAliasChange: (id: string, value: string) => void;
}) {
  const t = useMessages(tenantMcpMessages);
  const locale = useAppLocale();
  const id = useId();
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [hiddenMatches, setHiddenMatches] = useState<string[]>([]);
  const [technical, setTechnical] = useState(false);
  const [editingAlias, setEditingAlias] = useState<string | null>(null);
  const searching = Boolean(search.trim());
  const selectedIds = useMemo(() => new Set(selected), [selected]);
  const { aliases, availableIds } = useMemo(() => {
    const aliases = new Set<string>();
    const availableIds = new Set<string>();
    for (const operation of operations) {
      availableIds.add(operation.id);
      if (operation.coreOperationId) aliases.add(operation.coreOperationId);
    }
    return { aliases, availableIds };
  }, [operations]);
  const groups = useMemo(() => {
    const query = searchText(search);
    const grouped = new Map<
      string,
      {
        key: string;
        label: string;
        plugin?: string;
        items: TenantMcpOperation[];
        titleCounts: Map<string, number>;
      }
    >();
    for (const operation of operations) {
      // Prefer the installed plugin's versioned grant. Keep existing Core
      // grants visible and let administrators inspect both in technical mode.
      if (
        !technical &&
        aliases.has(operation.id) &&
        !selectedIds.has(operation.id)
      )
        continue;
      const { plugin, group } = operation;
      const key = plugin ? "plugin:" + plugin : "core:" + group;
      const entry = grouped.get(key) ?? {
        key,
        label: displayGroup(group, plugin, t),
        plugin,
        items: [],
        titleCounts: new Map<string, number>(),
      };
      if (operation.id.startsWith("plugin-record:")) entry.label = group;
      // Count before filtering so two records or forms with the same title
      // keep their distinguishing text even when just one matches a search.
      const title = operationTitle(operation, t, locale);
      entry.titleCounts.set(title, (entry.titleCounts.get(title) ?? 0) + 1);
      entry.items.push(operation);
      grouped.set(key, entry);
    }
    const rank = (plugin?: string) =>
      plugin === "custom.personal-my-day"
        ? 0
        : plugin === "custom.personal-companion-recordings"
          ? 1
          : plugin?.startsWith("custom.personal-")
            ? 2
            : plugin
              ? 3
              : 4;
    const result = [...grouped.values()].sort(
      (a, b) => rank(a.plugin) - rank(b.plugin),
    );
    if (!query) return result;
    return result.flatMap((entry) => {
      // Editing a match must not unmount the input as soon as its alias
      // stops matching the search that led to it.
      const items = entry.items.filter(
        (operation) =>
          operation.id === editingAlias ||
          [
            entry.label,
            operation.id,
            operation.name,
            operation.legacyName,
            operation.title,
            operation.description,
            operation.group,
            operation.plugin,
            Object.hasOwn(toolAliases, operation.id)
              ? toolAliases[operation.id]
              : undefined,
            Object.hasOwn(toolAliases, operation.id)
              ? mcpToolAliasName(toolAliases[operation.id])
              : undefined,
            operationSummary(operation, t),
          ].some((value) => value && searchText(value).includes(query)),
      );
      return items.length ? [{ ...entry, items }] : [];
    });
  }, [
    operations,
    search,
    t,
    locale,
    aliases,
    technical,
    selectedIds,
    toolAliases,
    editingAlias,
  ]);
  const unavailable = selected.filter((value) => !availableIds.has(value));
  const duplicateLabels = useMemo(() => {
    const labels = new Set<string>();
    const duplicates = new Set<string>();
    for (const { label } of groups) {
      if (labels.has(label)) duplicates.add(label);
      labels.add(label);
    }
    return duplicates;
  }, [groups]);
  const toggle = (value: string, checked: boolean) =>
    onChange(
      checked
        ? selectedIds.has(value)
          ? selected
          : [...selected, value]
        : selected.filter((item) => item !== value),
    );
  return (
    <fieldset className="grid gap-4">
      <legend className="mb-2 text-sm font-medium">{t("Tools")}</legend>
      {!anonymous && (
        <p className="text-sm text-muted-foreground">
          {t(
            "Write tools can change tenant data. Grant access only when needed.",
          )}
        </p>
      )}
      <div className="grid gap-2">
        <Label htmlFor={`${id}-search`}>{t("Search tools")}</Label>
        <Input
          id={`${id}-search`}
          type="search"
          value={search}
          disabled={disabled}
          onChange={(event) => {
            setSearch(event.target.value);
            setHiddenMatches([]);
            setEditingAlias(null);
          }}
        />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span aria-live="polite">
            {t("%{count} selected", { count: selected.length })}
          </span>
          <button
            type="button"
            aria-pressed={technical}
            className="cursor-pointer font-medium hover:underline"
            onClick={() => setTechnical(!technical)}
          >
            {technical
              ? t("Hide technical details")
              : t("Show technical details")}
          </button>
        </div>
      </div>
      {groups.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {anonymous && !operations.length
            ? t("No public tools")
            : t("No tools match your search.")}
        </p>
      )}
      {groups.length > 0 && (
        <div className="min-w-0 divide-y overflow-hidden rounded-lg border bg-background">
          {groups.map(({ key: group, label, plugin, items }, index) => {
            const section =
              index === 0 ||
              Boolean(plugin) !== Boolean(groups[index - 1].plugin);
            const reads = items.filter(
              (item) => !item.write && !selectedIds.has(item.id),
            );
            const open = searching
              ? !hiddenMatches.includes(group)
              : expanded === group;
            const count = items.filter((item) =>
              selectedIds.has(item.id),
            ).length;
            const panelId = `${id}-group-${index}`;
            return (
              <section key={group}>
                {section && (
                  <h4 className="border-b bg-muted/40 px-4 py-2 text-xs font-semibold text-muted-foreground">
                    {plugin ? t("Plugins") : t("Savia Core")}
                  </h4>
                )}
                <button
                  type="button"
                  className="flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                  aria-expanded={open}
                  aria-controls={panelId}
                  onClick={() => {
                    if (searching)
                      setHiddenMatches(
                        open
                          ? [...hiddenMatches, group]
                          : hiddenMatches.filter((name) => name !== group),
                      );
                    else setExpanded(open ? null : group);
                  }}
                >
                  <ChevronRight
                    aria-hidden
                    className={`size-4 shrink-0 transition-transform ${open ? "rotate-90" : ""}`}
                  />
                  <span className="min-w-0 flex-1 break-words">
                    {label}
                    {plugin && (technical || duplicateLabels.has(label)) && (
                      <span className="block break-all font-mono text-xs font-normal text-muted-foreground">
                        {plugin}
                      </span>
                    )}
                  </span>
                  <Badge
                    variant={count ? "secondary" : "outline"}
                    className="tabular-nums"
                  >
                    {t("%{count} of %{total} selected", {
                      count,
                      total: items.length,
                    })}
                  </Badge>
                </button>
                <div id={panelId} hidden={!open}>
                  {open && (
                    <div className="divide-y border-t">
                      {plugin &&
                        (plugin === "custom.personal-companion-recordings" ||
                          (!searching && reads.length > 1)) && (
                          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs sm:pl-11">
                            {plugin ===
                              "custom.personal-companion-recordings" && (
                              <p className="min-w-48 flex-1 text-muted-foreground">
                                {t("Recordings privacy")}
                              </p>
                            )}
                            {!searching && reads.length > 1 && (
                              <button
                                type="button"
                                disabled={disabled}
                                className="cursor-pointer font-medium text-primary hover:underline"
                                onClick={() =>
                                  onChange([
                                    ...selected,
                                    ...reads.map((op) => op.id),
                                  ])
                                }
                              >
                                {t("Select read tools")}
                              </button>
                            )}
                          </div>
                        )}
                      {items.map((operation, operationIndex) => {
                        const description =
                          operation.description || operation.name;
                        const title = operationTitle(operation, t, locale);
                        const summary = operationSummary(operation, t);
                        const controlTitle =
                          (groups[index].titleCounts.get(title) ?? 0) > 1
                            ? `${title} (${operation.name})`
                            : title;
                        const showSummary =
                          summary !== title &&
                          (operation.id.startsWith("personal:") ||
                            (groups[index].titleCounts.get(title) ?? 0) > 1);
                        const selected = selectedIds.has(operation.id);
                        const alias = Object.hasOwn(toolAliases, operation.id)
                          ? toolAliases[operation.id]
                          : "";
                        const editing = editingAlias === operation.id;
                        const callName = alias.trim()
                          ? mcpToolAliasName(alias)
                          : "";
                        const issue =
                          aliasIssue?.id === operation.id
                            ? aliasIssue
                            : undefined;
                        const aliasId = `${panelId}-alias-${operationIndex}`;
                        return (
                          <div key={operation.id}>
                            <label className="flex cursor-pointer items-start gap-3 px-4 py-3 text-sm hover:bg-muted has-[:checked]:bg-primary/5 has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-ring sm:pl-11">
                              <input
                                type="checkbox"
                                className="mt-0.5 size-4 shrink-0 accent-primary"
                                checked={selected}
                                disabled={disabled}
                                onChange={(event) =>
                                  toggle(operation.id, event.target.checked)
                                }
                              />
                              <span className="grid min-w-0 flex-1 gap-1">
                                <span className="flex flex-wrap items-start justify-between gap-2">
                                  <span className="min-w-0 font-medium break-words">
                                    {title}
                                  </span>
                                  {!anonymous && operation.public && (
                                    <Badge variant="outline">
                                      {t("Public tool")}
                                    </Badge>
                                  )}
                                  <Badge
                                    variant={
                                      operation.write
                                        ? "destructive"
                                        : "outline"
                                    }
                                  >
                                    {operation.write
                                      ? t("Write access")
                                      : t("Read only")}
                                  </Badge>
                                </span>
                                {showSummary && !technical && (
                                  <span className="text-xs break-words text-muted-foreground">
                                    {summary}
                                  </span>
                                )}
                                {technical && (
                                  <span className="grid gap-1 break-all font-mono text-xs text-muted-foreground">
                                    {title !== description && (
                                      <span>
                                        {description.startsWith(title + " (")
                                          ? description
                                              .slice(title.length)
                                              .trim()
                                              .slice(1, -1)
                                          : description}
                                      </span>
                                    )}
                                    <span>{operation.name}</span>
                                  </span>
                                )}
                              </span>
                            </label>
                            {selected && (
                              <div className="grid gap-2 px-4 pb-3 text-sm sm:pl-11">
                                {editing ? (
                                  <>
                                    <Label htmlFor={aliasId}>
                                      {t("Tool name (optional)")}
                                    </Label>
                                    <Input
                                      id={aliasId}
                                      autoFocus
                                      aria-label={`${t("Tool name (optional)")}: ${controlTitle}`}
                                      aria-invalid={!!issue}
                                      aria-describedby={`${aliasId}-help${issue ? ` ${aliasId}-error` : ""}`}
                                      value={alias}
                                      disabled={disabled}
                                      onChange={(event) =>
                                        onAliasChange(
                                          operation.id,
                                          event.target.value,
                                        )
                                      }
                                    />
                                    <p
                                      id={`${aliasId}-help`}
                                      className="text-xs text-muted-foreground"
                                    >
                                      {t("Tool name help")}
                                    </p>
                                    {issue && (
                                      <p
                                        id={`${aliasId}-error`}
                                        className="text-xs text-destructive"
                                        role="alert"
                                      >
                                        {issue.reason === "conflict"
                                          ? t("Conflicting tool name")
                                          : t("Invalid tool name")}
                                      </p>
                                    )}
                                    <div className="flex flex-wrap gap-3">
                                      <button
                                        type="button"
                                        className="cursor-pointer text-xs font-medium text-primary hover:underline"
                                        disabled={disabled}
                                        onClick={() => setEditingAlias(null)}
                                      >
                                        {t("Done")}
                                      </button>
                                      {alias && (
                                        <button
                                          type="button"
                                          className="cursor-pointer text-xs font-medium text-primary hover:underline"
                                          disabled={disabled}
                                          onClick={() => {
                                            onAliasChange(operation.id, "");
                                            setEditingAlias(null);
                                          }}
                                        >
                                          {t("Use default name")}
                                        </button>
                                      )}
                                    </div>
                                  </>
                                ) : (
                                  <div className="flex flex-wrap items-center gap-3">
                                    {callName && (
                                      <span className="grid min-w-0 gap-1 text-xs">
                                        <span className="font-medium break-words">
                                          {alias.trim()}
                                        </span>
                                        <span className="break-all text-muted-foreground">
                                          {t("Call name")}:{" "}
                                          <code>{callName}</code>
                                        </span>
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      aria-expanded={false}
                                      aria-label={`${alias ? t("Edit tool name") : t("Set tool name")}: ${controlTitle}`}
                                      className="cursor-pointer text-xs font-medium text-primary hover:underline"
                                      disabled={disabled}
                                      onClick={() =>
                                        setEditingAlias(operation.id)
                                      }
                                    >
                                      {alias
                                        ? t("Edit tool name")
                                        : t("Set tool name")}
                                    </button>
                                  </div>
                                )}
                                {editing && callName && (
                                  <span className="break-all text-xs text-muted-foreground">
                                    {t("Call name")}: <code>{callName}</code>
                                  </span>
                                )}
                                {!editing && issue && (
                                  <p
                                    className="text-xs text-destructive"
                                    role="alert"
                                  >
                                    {issue.reason === "conflict"
                                      ? t("Conflicting tool name")
                                      : t("Invalid tool name")}
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
      {unavailable.length > 0 && (
        <fieldset className="grid gap-2 border-t pt-3">
          <legend className="text-sm font-medium">
            {t("Unavailable tools")}
          </legend>
          {unavailable.map((value) => (
            <label key={value} className="flex items-center gap-3 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked
                disabled={disabled}
                onChange={(event) => toggle(value, event.target.checked)}
              />
              {value}
            </label>
          ))}
        </fieldset>
      )}
    </fieldset>
  );
}

function antigravityConfig(server: TenantMcpServer) {
  const key = (server.handle || "savia") + "-" + server.id.slice(0, 8);
  return JSON.stringify(
    { mcpServers: { [key]: { serverUrl: server.url } } },
    null,
    2,
  );
}

function ConnectionGuide({
  server,
  copied,
  copy,
}: {
  server: TenantMcpServer;
  copied: boolean;
  copy: () => void;
}) {
  const t = useMessages(tenantMcpMessages);
  return (
    <div className="mt-4 grid min-w-0 gap-4 rounded-md border p-4 text-sm">
      <p className="text-muted-foreground">
        {server.access === "public"
          ? t("Public instructions")
          : t("OAuth instructions")}
      </p>
      <div className="grid gap-1">
        <h4 className="font-medium">ChatGPT</h4>
        <p>{t("ChatGPT instructions")}</p>
      </div>
      <div className="grid gap-1">
        <h4 className="font-medium">Claude</h4>
        <p>{t("Claude instructions")}</p>
      </div>
      <div className="grid min-w-0 gap-2">
        <h4 className="font-medium">Antigravity</h4>
        <p>{t("Antigravity instructions")}</p>
        <pre className="min-w-0 overflow-x-auto rounded-md bg-muted p-3 text-xs">
          <code>{antigravityConfig(server)}</code>
        </pre>
        <Button
          type="button"
          className="justify-self-start"
          variant="outline"
          onClick={copy}
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          {copied ? t("Copied") : t("Copy JSON")}
        </Button>
      </div>
      <div className="grid min-w-0 gap-1">
        <h4 className="font-medium">Gemini CLI</h4>
        <code className="min-w-0 overflow-x-auto rounded-md bg-muted p-2 text-xs">
          {`gemini mcp add --transport http savia "${server.url}"`}
        </code>
      </div>
    </div>
  );
}
