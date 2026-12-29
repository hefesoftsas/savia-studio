import { useCallback, useEffect, useRef, useState } from "react";
import type {
  PersonalMailMessage,
  PersonalMailPage,
  PersonalMailProvider,
  SendPersonalMailInput,
} from "@savia/studio-shared/mail-contracts";
import { ApiClientError } from "@/api/api-client";
import { useRealtimeRefresh } from "@/realtime/use-realtime-refresh";
import { translateMessage, useAppLocale } from "@/i18n/core";
import { myDayStateMessages } from "./my-day-state-messages";

export type MailConnection = {
  provider: PersonalMailProvider;
  status: string;
  id?: string;
  updatedAt?: string;
  externalAccountLabel?: string | null;
};
export type PersonalMailLike = {
  listConnections(
    refresh?: boolean,
  ): Promise<Array<Omit<MailConnection, "provider"> & { provider: string }>>;
  clearCache?(): void;
  listMessages(input: {
    provider: PersonalMailProvider;
    query?: string;
  }): Promise<PersonalMailMessage[]>;
  listMessagePage?(input: {
    provider: PersonalMailProvider;
    cursor?: string;
  }): Promise<PersonalMailPage>;
  sendMail(
    input: SendPersonalMailInput,
  ): Promise<{ provider: PersonalMailProvider; action: "send-email" }>;
};
export type MailRow = PersonalMailMessage & {
  provider: PersonalMailProvider;
  accountLabel: string;
};
type MailPageLoadResult = "failed" | void;
export type MailState = {
  connections: MailConnection[];
  reconnectRequired: PersonalMailProvider[];
  messages: MailRow[];
  loading: boolean;
  loadingMore?: boolean;
  hasMore?: Partial<Record<PersonalMailProvider, boolean>>;
  loadMore?(providers?: PersonalMailProvider[]): Promise<MailPageLoadResult>;
  errors: string[];
  sessionRevision: number;
  paginationRevision?: number;
  newMessageCount?: number;
  dismissNewMessages?(): void;
  refresh(): Promise<void>;
  reloadConnections?(): void;
};
type MailError =
  | { kind: "connections" }
  | { kind: "inbox" | "older-page"; provider: PersonalMailProvider };
export function mailProviderLabel(provider: PersonalMailProvider): string {
  return provider === "gmail" ? "Gmail" : "Outlook";
}
export function isMailClient(value: unknown): value is PersonalMailLike {
  const client = value as Partial<PersonalMailLike> | undefined;
  return (
    typeof client?.listConnections === "function" &&
    typeof client.listMessages === "function" &&
    typeof client.sendMail === "function"
  );
}
const empty = {
  reconnectRequired: [] as PersonalMailProvider[],
  connections: [] as MailConnection[],
  messages: [] as MailRow[],
  loading: false,
  loadingMore: false,
  hasMore: {} as Partial<Record<PersonalMailProvider, boolean>>,
  errors: [] as MailError[],
  newMessageCount: 0,
};
export function mailConnectionKey(connection: MailConnection): string {
  return JSON.stringify([
    connection.provider,
    connection.id ?? null,
    connection.updatedAt ?? null,
    connection.externalAccountLabel ?? null,
  ]);
}

function availableContinuations(
  connections: MailConnection[],
  cursors: Map<string, string | null>,
) {
  return Object.fromEntries(
    connections.map((connection) => [
      connection.provider,
      Boolean(cursors.get(mailConnectionKey(connection))),
    ]),
  );
}
function sortedRows(rows: MailRow[]) {
  const unique = [
    ...new Map(rows.map((row) => [`${row.provider}:${row.id}`, row])).values(),
  ];
  const date = (row: MailRow) => {
    const value = Date.parse(row.receivedAt ?? "");
    return Number.isFinite(value) ? value : -Infinity;
  };
  return unique.sort(
    (a, b) =>
      date(b) - date(a) ||
      `${a.provider}:${a.id}`.localeCompare(`${b.provider}:${b.id}`),
  );
}
function canRefreshMail() {
  return document.visibilityState === "visible" && navigator.onLine;
}
export function useMyDayMail(client: PersonalMailLike | undefined): MailState {
  const locale = useAppLocale();
  const [snapshot, setSnapshot] = useState({ ...empty, owner: client });
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const [sessionRevision, setSessionRevision] = useState(0);
  const [paginationRevision, setPaginationRevision] = useState(0);
  const [active, setActive] = useState(canRefreshMail);
  const revision = useRef(0);
  const pending = useRef<
    | { kind: "head"; promise: Promise<void> }
    | { kind: "continuation"; promise: Promise<MailPageLoadResult> }
    | null
  >(null);
  const knownMessages = useRef(new Map<string, Set<string>>());
  const continuations = useRef(new Map<string, string | null>());
  const history = useRef(new Map<string, MailRow[]>());
  const refresh = useCallback((): Promise<void> => {
    // Manual, focus, and realtime refreshes share one read.
    if (pending.current?.kind === "head") return pending.current.promise;
    // A head refresh supersedes an in-flight older-page request. Its revision
    // check prevents that cursor response from changing the refreshed inbox.
    if (pending.current?.kind === "continuation") pending.current = null;
    const request = ++revision.current;
    if (!client) {
      setSnapshot({ ...empty, owner: client });
      return Promise.resolve();
    }
    setSnapshot((previous) => ({
      ...previous,
      loading: true,
      loadingMore: false,
      errors: [],
    }));
    const read = async () => {
      try {
        const allConnections = await client.listConnections(true);
        if (request !== revision.current) return;
        const reconnectRequired = allConnections
          .filter(
            (entry) =>
              entry.status === "reconnect_required" &&
              (entry.provider === "gmail" || entry.provider === "outlook"),
          )
          .map((entry) => entry.provider as PersonalMailProvider);
        const connections = allConnections.filter(
          (entry): entry is MailConnection =>
            entry.status === "connected" &&
            (entry.provider === "gmail" || entry.provider === "outlook"),
        );
        const currentAccounts = new Set(connections.map(mailConnectionKey));
        for (const key of knownMessages.current.keys()) {
          if (!currentAccounts.has(key)) knownMessages.current.delete(key);
        }
        for (const key of continuations.current.keys()) {
          if (!currentAccounts.has(key)) {
            continuations.current.delete(key);
            history.current.delete(key);
          }
        }
        const previous =
          snapshotRef.current.owner === client ? snapshotRef.current : empty;
        const retainedConnections = previous.connections.filter((connection) =>
          currentAccounts.has(mailConnectionKey(connection)),
        );
        const retainedProviders = new Set(
          retainedConnections.map(({ provider }) => provider),
        );
        const retained = previous.messages.filter((row) =>
          retainedProviders.has(row.provider),
        );
        const removedAccount =
          retainedConnections.length !== previous.connections.length;
        setSnapshot({
          ...previous,
          connections,
          reconnectRequired,
          messages: retained,
          loading: connections.length > 0,
          loadingMore: false,
          hasMore: availableContinuations(connections, continuations.current),
          errors: [],
          owner: client,
          newMessageCount: removedAccount ? 0 : previous.newMessageCount,
        });
        const results = await Promise.allSettled(
          connections.map(async (connection) => {
            const page = client.listMessagePage
              ? await client.listMessagePage({ provider: connection.provider })
              : {
                  messages: await client.listMessages({
                    provider: connection.provider,
                  }),
                  nextCursor: null,
                };
            return {
              nextCursor: page.nextCursor,
              messages: page.messages.map((message) => ({
                ...message,
                provider: connection.provider,
                accountLabel:
                  connection.externalAccountLabel ??
                  mailProviderLabel(connection.provider),
              })),
            };
          }),
        );
        if (request !== revision.current) return;
        let discovered = 0;
        const messages = results.flatMap((result, index) => {
          const connection = connections[index]!;
          const key = mailConnectionKey(connection);
          if (result.status === "rejected") {
            const denied =
              result.reason instanceof ApiClientError &&
              [401, 403].includes(result.reason.status);
            if (denied) {
              knownMessages.current.delete(key);
              continuations.current.delete(key);
              history.current.delete(key);
              return [];
            }
            return retained.filter(
              (row) => row.provider === connection.provider,
            );
          }
          const known = knownMessages.current.get(key);
          if (known)
            discovered += result.value.messages.filter(
              (row) => !known.has(row.id),
            ).length;
          // Keep only the current bounded page; the first successful read is a baseline.
          knownMessages.current.set(
            key,
            new Set(result.value.messages.map((row) => row.id)),
          );
          if (!history.current.has(key))
            continuations.current.set(key, result.value.nextCursor);
          const rows = sortedRows([
            ...(history.current.get(key) ?? []),
            ...result.value.messages,
          ]);
          if (history.current.has(key)) history.current.set(key, rows);
          return rows;
        });
        const errors: MailError[] = results.flatMap((result, index) =>
          result.status === "rejected"
            ? [{ kind: "inbox", provider: connections[index]!.provider }]
            : [],
        );
        setSnapshot((current) => ({
          connections,
          reconnectRequired,
          messages: sortedRows(messages),
          loading: false,
          loadingMore: false,
          hasMore: availableContinuations(connections, continuations.current),
          owner: client,
          errors,
          newMessageCount: current.newMessageCount + discovered,
        }));
      } catch (error) {
        if (request === revision.current) {
          const denied =
            error instanceof ApiClientError &&
            [401, 403].includes(error.status);
          if (denied) {
            knownMessages.current.clear();
            continuations.current.clear();
            history.current.clear();
          }
          setSnapshot((current) => ({
            ...(denied || current.owner !== client ? empty : current),
            loading: false,
            owner: client,
            errors: [{ kind: "connections" }],
          }));
        }
      }
    };
    const promise = read().finally(() => {
      if (request === revision.current) pending.current = null;
    });
    pending.current = { kind: "head", promise };
    return promise;
  }, [client]);
  const loadMore = useCallback(
    (providers?: PersonalMailProvider[]): Promise<MailPageLoadResult> => {
      if (pending.current) return pending.current.promise;
      if (!client?.listMessagePage) return Promise.resolve();
      const request = revision.current;
      const previous = snapshotRef.current;
      const targets = previous.connections.filter(
        (connection) =>
          (!providers || providers.includes(connection.provider)) &&
          continuations.current.get(mailConnectionKey(connection)),
      );
      if (!targets.length) return Promise.resolve();
      const retainedErrors = previous.errors.filter(
        (error) =>
          error.kind !== "older-page" ||
          !targets.some((connection) => connection.provider === error.provider),
      );
      setSnapshot((current) => ({
        ...current,
        loadingMore: true,
        errors: retainedErrors,
      }));
      const read = async (): Promise<MailPageLoadResult> => {
        const results = await Promise.allSettled(
          targets.map(async (connection) => {
            const cursor = continuations.current.get(
              mailConnectionKey(connection),
            )!;
            const page = await client.listMessagePage!({
              provider: connection.provider,
              cursor,
            });
            return { cursor, page };
          }),
        );
        if (request !== revision.current) return;
        let rows = [...previous.messages];
        const errors = [...retainedErrors];
        let restartInbox = false;
        for (const [index, result] of results.entries()) {
          const connection = targets[index]!;
          const key = mailConnectionKey(connection);
          if (result.status === "rejected") {
            const staleCursor =
              result.reason instanceof ApiClientError &&
              result.reason.code === "PERSONAL_INTEGRATION_CONNECTION_CHANGED";
            if (
              staleCursor ||
              (result.reason instanceof ApiClientError &&
                [401, 403].includes(result.reason.status))
            ) {
              rows = rows.filter((row) => row.provider !== connection.provider);
              history.current.delete(key);
              continuations.current.delete(key);
              knownMessages.current.delete(key);
            }
            if (staleCursor) {
              restartInbox = true;
              continue;
            }
            errors.push({ kind: "older-page", provider: connection.provider });
            continue;
          }
          const { cursor, page } = result.value;
          // A repeating upstream cursor cannot make progress. Stop that stream.
          continuations.current.set(
            key,
            page.nextCursor === cursor ? null : page.nextCursor,
          );
          const additions = page.messages.map((message) => ({
            ...message,
            provider: connection.provider,
            accountLabel:
              connection.externalAccountLabel ??
              mailProviderLabel(connection.provider),
          }));
          rows = sortedRows([...rows, ...additions]);
          history.current.set(
            key,
            rows.filter((row) => row.provider === connection.provider),
          );
        }
        const update = {
          messages: rows,
          errors,
          loadingMore: false,
          hasMore: availableContinuations(
            previous.connections,
            continuations.current,
          ),
          ...(restartInbox ? { newMessageCount: 0 } : {}),
        };
        setSnapshot((current) => ({ ...current, ...update }));
        if (restartInbox) {
          // The head read must see the cleared inbox even before React renders.
          snapshotRef.current = { ...snapshotRef.current, ...update };
          setPaginationRevision((value) => value + 1);
          pending.current = null;
          client.clearCache?.();
          await refresh();
        }
        return errors.length > retainedErrors.length ? "failed" : undefined;
      };
      const promise = read().finally(() => {
        if (request === revision.current) pending.current = null;
      });
      pending.current = { kind: "continuation", promise };
      return promise;
    },
    [client, refresh],
  );
  const reloadConnections = useCallback(() => {
    if (!client) return;
    ++revision.current;
    pending.current = null;
    if (canRefreshMail()) void refresh();
  }, [client, refresh]);
  const refreshAfterHint = useCallback(async () => {
    const head = pending.current?.kind === "head" ? pending.current : null;
    const request = revision.current;
    // A hint received during a head read needs one later inventory check.
    // The realtime hook coalesces additional hints while this is pending.
    if (head) await head.promise;
    if (request === revision.current) await refresh();
  }, [refresh]);
  useEffect(() => {
    knownMessages.current.clear();
    continuations.current.clear();
    history.current.clear();
    snapshotRef.current = { ...empty, owner: client };
    setSnapshot(snapshotRef.current);
    if (canRefreshMail()) void refresh();
    const clear = () => {
      ++revision.current;
      pending.current = null;
      knownMessages.current.clear();
      continuations.current.clear();
      history.current.clear();
      snapshotRef.current = { ...empty, owner: client };
      setSnapshot(snapshotRef.current);
      setSessionRevision((value) => value + 1);
      if (canRefreshMail()) void refresh();
    };
    window.addEventListener("savia:principal-changed", clear);
    window.addEventListener("savia:session-cleared", clear);
    window.addEventListener(
      "savia:personal-integrations-changed",
      reloadConnections,
    );
    return () => {
      ++revision.current;
      pending.current = null;
      window.removeEventListener("savia:principal-changed", clear);
      window.removeEventListener("savia:session-cleared", clear);
      window.removeEventListener(
        "savia:personal-integrations-changed",
        reloadConnections,
      );
    };
  }, [client, refresh, reloadConnections]);
  useEffect(() => {
    const resume = () => {
      const available = canRefreshMail();
      setActive(available);
      if (available) void refresh();
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    window.addEventListener("offline", resume);
    window.addEventListener("focus", resume);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", resume);
      window.removeEventListener("focus", resume);
    };
  }, [refresh]);
  useRealtimeRefresh({
    topics: ["personal-integrations"],
    enabled: Boolean(client) && active,
    refresh: refreshAfterHint,
  });
  const dismissNewMessages = useCallback(() => {
    setSnapshot((current) => ({ ...current, newMessageCount: 0 }));
  }, []);
  const state = {
    ...(snapshot.owner === client
      ? snapshot
      : { ...empty, loading: Boolean(client) }),
    sessionRevision,
    paginationRevision,
    refresh,
    reloadConnections,
    loadMore,
    dismissNewMessages,
  };
  return {
    ...state,
    errors: state.errors.map((error) => {
      if (error.kind === "connections")
        return translateMessage(
          myDayStateMessages,
          "Could not check your mail connections. Try again.",
          locale,
        );
      return translateMessage(
        myDayStateMessages,
        error.kind === "inbox"
          ? "No pudimos cargar %{provider}. Actualiza o revisa la conexión."
          : "Could not load more mail from %{provider}. Try again.",
        locale,
        { provider: mailProviderLabel(error.provider) },
      );
    }),
  };
}
