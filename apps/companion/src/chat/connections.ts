import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauri, native } from "../client";
import type { Answer } from "./conversation";
import type { MessageKey } from "../i18n";
import {
  directory,
  go,
  placeholders,
  providerListSchema,
  providerSchema,
  type Provider,
  type ProviderKind,
  unpack,
} from "./catalog";

export function providerError(error: unknown): MessageKey {
  switch (error instanceof Error ? error.message : error) {
    case "CHAT_PLAN_DENIED":
    case "CHAT_PLAN_SCOPE":
      return "chatPlanDenied";
    case "CHAT_PLAN_EXPIRED":
      return "chatPlanExpired";
    case "CHAT_PLAN_SAVE_REVOKE_UNCONFIRMED":
      return "chatPlanSaveRevoke";
    case "CHAT_PLAN_CANCEL_REVOKE_UNCONFIRMED":
      return "chatPlanCancelRevoke";
    case "CHAT_PLAN_CANCELLED":
      return "chatPlanCancelled";
    case "CHAT_PLAN_INVALID":
      return "chatPlanInvalid";
    case "CHAT_PLAN_BUSY":
      return "chatPlanBusy";
    case "CHAT_PLAN_STORAGE":
      return "chatPlanStorage";
    case "CHAT_PLAN_BROWSER":
      return "chatPlanBrowser";
    case "CHAT_PLAN_CAPACITY":
      return "chatPlanCapacity";
    case "CHAT_PLAN_REAUTH":
      return "chatPlanReauth";
    case "CHAT_PLAN_INELIGIBLE":
      return "chatPlanIneligible";
    case "CHAT_PLAN_LIMIT":
      return "chatPlanLimit";
    case "CHAT_PLAN_UNAVAILABLE":
      return "chatPlanUnavailable";
    case "CHAT_PROVIDER_URL":
      return "chatInvalidEndpoint";
    case "CHAT_PROVIDER_INVALID":
      return "chatKeyInvalid";
    case "CHAT_PROVIDER_STORAGE":
      return "chatKeyStorage";
    case "CHAT_PROVIDER_CHANGED":
      return "chatProviderChanged";
    case "CHAT_ACCESS_DENIED":
      return "chatCatalogAccess";
    case "CHAT_RATE_LIMITED":
      return "chatRate";
    case "CHAT_CATALOG_EMPTY":
      return "chatEmptyCatalog";
    default:
      return "chatCatalogOffline";
  }
}

type Pending = Partial<Record<ProviderKind, boolean>>;
type Errors = Partial<Record<ProviderKind, MessageKey>>;

// Read each key in the native host. Only the explicit Connect action passes a
// key in, and the response contains sanitized model / connection data.
export function useConnections(hidden: boolean) {
  const [items, setItems] = useState(placeholders);
  const [welcome, setWelcome] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [pending, setPending] = useState<Pending>({});
  const inFlight = useRef(new Set<ProviderKind>());
  const revisions = useRef(new Map<ProviderKind, number>());
  const current = useRef(0);
  const dir = useMemo(() => directory(items), [items]);

  const operation = useCallback(
    async (
      kind: ProviderKind,
      command: string,
      args: Record<string, unknown>,
    ) => {
      if (!isTauri() || inFlight.current.has(kind)) return;
      inFlight.current.add(kind);
      setPending((prev) => ({ ...prev, [kind]: true }));
      setErrors((prev) => ({ ...prev, [kind]: undefined }));
      try {
        const next = providerSchema.parse(await native<unknown>(command, args));
        if (next.kind !== kind) throw "CHAT_PROVIDER_CHANGED";
        if (next.welcome) setWelcome(true);
        if (next.issue)
          setErrors((prev) => ({ ...prev, [kind]: providerError(next.issue) }));
        setItems((previous) =>
          previous.map((item) => (item.kind === kind ? next : item)),
        );
        return next;
      } catch (error) {
        if (
          kind !== go &&
          command === "chat_provider_refresh" &&
          (error === "CHAT_CATALOG_EMPTY" || error === "CHAT_ACCESS_DENIED")
        ) {
          setItems((prev) =>
            prev.map((item) =>
              item.kind === kind ? { ...item, live: false, models: [] } : item,
            ),
          );
        }
        setErrors((prev) => ({ ...prev, [kind]: providerError(error) }));
      } finally {
        revisions.current.set(kind, (revisions.current.get(kind) ?? 0) + 1);
        inFlight.current.delete(kind);
        setPending((prev) => ({ ...prev, [kind]: false }));
      }
    },
    [],
  );
  const refresh = useCallback(
    (p: Provider) =>
      p.kind === "chatgpt"
        ? operation("chatgpt", "chat_plan_manage", {
            action: "refresh",
            account: p.id,
          })
        : operation(p.kind, "chat_provider_refresh", { provider: p.id }),
    [operation],
  );

  const reload = useCallback(async () => {
    const run = ++current.current;
    const before = new Map(revisions.current);
    if (!isTauri()) {
      setLoaded(true);
      return;
    }
    setReloading(true);
    // OS credential prompts can remain open after losing focus. A late
    // response must never overwrite a newer, explicitly verified connection.
    const timeout = window.setTimeout(() => {
      if (run !== current.current) return;
      setReloading(false);
      setWaiting(true);
      setFailed(true);
      setLoaded(true);
    }, 30_000);
    try {
      const providers = providerListSchema.parse(
        await native<unknown>("chat_provider_list"),
      );
      if (run !== current.current) return;
      const fresh = providers.filter(
        ({ kind }) =>
          !inFlight.current.has(kind) &&
          before.get(kind) === revisions.current.get(kind),
      );
      setItems((prev) =>
        providers.map(
          (p) =>
            fresh.find((item) => item.kind === p.kind) ??
            prev.find((item) => item.kind === p.kind) ??
            p,
        ),
      );
      setFailed(false);
      setErrors((prev) => {
        const next = { ...prev };
        for (const p of fresh) {
          if (p.issue) next[p.kind] = providerError(p.issue);
          else delete next[p.kind];
        }
        return next;
      });
      for (const p of fresh)
        if (p.connected && !p.live && !p.issue) void refresh(p);
    } catch {
      if (run === current.current) setFailed(true);
    } finally {
      window.clearTimeout(timeout);
      if (run === current.current) {
        setLoaded(true);
        setReloading(false);
        setWaiting(false);
      }
    }
  }, [refresh]);

  useEffect(() => {
    void reload();
    return () => {
      current.current++;
    };
  }, [reload]);

  const goConnected = !!items.find((p) => p.kind === go)?.connected;
  useEffect(() => {
    if (hidden || !isTauri()) return;
    let active = true;
    let sequence = 0;
    const check = async () => {
      const run = ++sequence;
      const connected = await native<boolean>("runner_ai_ready").catch(
        () => false,
      );
      if (!active || run !== sequence || goConnected === connected) return;
      setItems((prev) =>
        prev.map((p) =>
          p.kind === go ? { ...p, connected: connected === true } : p,
        ),
      );
      if (connected && loaded && !failed)
        void operation(go, "chat_provider_refresh", { provider: go });
    };
    window.addEventListener("focus", check);
    if (loaded) void check();
    return () => {
      active = false;
      window.removeEventListener("focus", check);
    };
  }, [hidden, loaded, goConnected, failed, operation]);
  const report = (answer: Answer) => {
    const issue =
      answer.issue === "planLimit"
        ? "CHAT_PLAN_LIMIT"
        : answer.issue === "planIneligible"
          ? "CHAT_PLAN_INELIGIBLE"
          : answer.issue === "planReauth"
            ? "CHAT_PLAN_REAUTH"
            : undefined;
    if (!issue) return;
    const id = unpack(answer.model).provider;
    if (!id.startsWith("chatgpt-")) return;
    setItems((previous) =>
      previous.map((p) => (p.id === id ? { ...p, issue, live: false } : p)),
    );
    // A terminal refresh error has already invalidated the native session.
    // Re-read it so a saved profile can be reauthorized with its issued ID.
    if (issue === "CHAT_PLAN_REAUTH") void reload();
  };
  const currentIssue = items.find((p) => p.kind === "chatgpt")?.issue;
  return {
    dir,
    welcome,
    dismissWelcome: () => setWelcome(false),
    report,
    managePlan: async (
      action: "login" | "select" | "logout" | "forget",
      account?: string,
      attempt?: string,
    ) => {
      const next = await operation("chatgpt", "chat_plan_manage", {
        action,
        account,
        attempt,
      });
      if (next?.connected && !next.issue && action === "select")
        return refresh(next);
      return next;
    },
    loaded,
    failed,
    reloading,
    waiting,
    errors: currentIssue
      ? { ...errors, chatgpt: providerError(currentIssue) }
      : errors,
    pending,
    reload,
    refresh,
    connect: (
      kind: ProviderKind,
      apiKey: string,
      baseUrl: string | null,
      remember: boolean,
    ) =>
      operation(kind, "chat_provider_connect", {
        kind,
        apiKey,
        baseUrl,
        remember,
      }),
    disconnect: (p: Provider) =>
      operation(p.kind, "chat_provider_disconnect", {
        kind: p.kind,
        provider: p.id,
      }),
  };
}
export type Connections = ReturnType<typeof useConnections>;
