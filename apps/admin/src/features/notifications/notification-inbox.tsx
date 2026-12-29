import "@/i18n/locales/notification-inbox";
import { useEffect, useRef, useState } from "react";
import { useTranslate } from "ra-core";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "react-router-dom";
import { getSessionReadsPaused } from "@/auth/logout-progress";
import { getOnlineStatus } from "@/offline/connectivity-status";
import { useOnlineStatus } from "@/offline/use-online-status";
import {
  getSessionGeneration,
  useSessionGeneration,
} from "@/auth/session-scope";
import {
  Archive,
  Bell,
  Check,
  CheckCheck,
  CircleAlert,
  CircleCheck,
  Inbox,
  LoaderCircle,
  Megaphone,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ReadRefreshStatus } from "@/components/admin/read-refresh-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { scheduleReadInvalidation } from "@/realtime/read-invalidation";
import {
  notificationClient,
  type InboxFilter,
  type NoticeItem,
  type NotificationClient,
} from "./client";
import {
  notificationReadKey,
  useLinkedNotice,
  useNotificationInbox,
} from "./queries";
import { PushDeviceControl } from "./push-device-control";

const filterIds: InboxFilter[] = ["all", "unread", "pending"];

function formatTime(createdAt: number): string {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString();
}

function isoTime(createdAt: number): string | undefined {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString();
}

function NoticeIcon({ kind }: { kind: string }) {
  const Icon = kind === "admin-message" ? Megaphone : Bell;
  return (
    <span className="mt-0.5 hidden size-9 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground md:flex">
      <Icon className="size-4" aria-hidden="true" />
    </span>
  );
}

export function NotificationInbox({
  client = notificationClient,
}: {
  client?: NotificationClient;
}) {
  const [filter, setFilter] = useState<InboxFilter>("all");
  const [busy, setBusy] = useState<Map<number, Set<string>>>(() => new Map());
  const [actionError, setActionError] = useState<{
    sessionGeneration: number;
    message: string;
  }>();
  const bulkReadProgress = useRef<{
    sessionGeneration: number;
    cursor: string;
  } | null>(null);
  const translate = useTranslate();
  const t = (key: string) => translate(`savia.notificationInbox.${key}`);
  const queryClient = useQueryClient();
  const sessionGeneration = useSessionGeneration();
  const online = useOnlineStatus();
  const inbox = useNotificationInbox(filter, client);
  const location = useLocation();
  const requested = new URLSearchParams(location.search).get("noticeId");
  const noticeId =
    requested && /^ntf_(?:[a-f0-9]{16}){1,2}$/.test(requested)
      ? requested
      : undefined;
  useEffect(() => {
    if (noticeId) setFilter("all");
  }, [noticeId]);
  const focusedNotice = useRef<string | null>(null);
  const noticeElement = useRef<HTMLLIElement>(null);
  const isCurrentSession = () => sessionGeneration === getSessionGeneration();
  const hasInboxAccess = () =>
    isCurrentSession() &&
    !getSessionReadsPaused() &&
    queryClient.getQueryData(
      notificationReadKey(sessionGeneration, "inbox", filter),
    ) !== undefined;
  const canRunAction = () => getOnlineStatus() && hasInboxAccess();

  const refresh = () => {
    const queryKeys = [
      notificationReadKey(sessionGeneration, "unread-count"),
      ...queryClient
        .getQueryCache()
        .findAll({ queryKey: notificationReadKey(sessionGeneration, "inbox") })
        .map(({ queryKey }) => queryKey),
    ];
    if (getSessionReadsPaused() || !getOnlineStatus())
      return Promise.all(
        queryKeys.map((queryKey) =>
          queryClient.invalidateQueries({
            queryKey,
            exact: true,
            refetchType: "none",
          }),
        ),
      );
    // Query failures have their own retry controls. A successful action stays successful.
    return scheduleReadInvalidation(queryClient, queryKeys, {
      immediate: true,
    }).catch(() => undefined);
  };

  const run = async (id: string, action: () => Promise<unknown>) => {
    if (!canRunAction()) return;
    setBusy((current) => {
      const next = new Map(current);
      const sessionBusy = new Set(next.get(sessionGeneration));
      sessionBusy.add(id);
      next.set(sessionGeneration, sessionBusy);
      return next;
    });
    setActionError(undefined);
    try {
      await action().finally(() => {
        if (isCurrentSession()) return refresh();
      });
    } catch {
      if (hasInboxAccess())
        setActionError({ sessionGeneration, message: t("actionError") });
    } finally {
      setBusy((current) => {
        const sessionBusy = current.get(sessionGeneration);
        if (!sessionBusy) return current;
        const next = new Map(current);
        const remaining = new Set(sessionBusy);
        remaining.delete(id);
        if (remaining.size > 0) next.set(sessionGeneration, remaining);
        else next.delete(sessionGeneration);
        return next;
      });
    }
  };

  const markAllRead = async () => {
    const saved = bulkReadProgress.current;
    let cursor =
      saved?.sessionGeneration === sessionGeneration ? saved.cursor : undefined;
    do {
      if (!canRunAction()) return;
      const page = await client.readAll(cursor);
      if (!isCurrentSession()) return;
      cursor = page.nextCursor ?? undefined;
      bulkReadProgress.current = cursor ? { sessionGeneration, cursor } : null;
    } while (cursor);
  };

  const items: NoticeItem[] =
    inbox.data?.pages.flatMap((page) => page.items) ?? [];
  // Only an event identifier travels in the push. Resolve it against this
  // session's deliveries, keeping the recipient identifier out of the URL.
  const loadedId = noticeId
    ? items.find(
        (item) =>
          item.id.startsWith(`dlv_${noticeId}_`) &&
          item.source.kind !== "unavailable",
      )?.id
    : undefined;
  const linked = useLinkedNotice(
    !loadedId && filter === "all" && inbox.isSuccess ? noticeId : undefined,
    client,
  );
  if (
    noticeId &&
    !loadedId &&
    filter === "all" &&
    linked.data &&
    inbox.isSuccess
  )
    items.unshift(linked.data);
  const targetId = loadedId ?? (filter === "all" ? linked.data?.id : undefined);
  useEffect(() => {
    if (focusedNotice.current !== noticeId || !targetId)
      focusedNotice.current = null;
    if (
      noticeId &&
      targetId &&
      focusedNotice.current !== noticeId &&
      noticeElement.current
    ) {
      noticeElement.current.focus();
      focusedNotice.current = noticeId;
    }
  }, [noticeId, targetId]);
  const busyIds = busy.get(sessionGeneration) ?? new Set<string>();
  const showEmpty =
    !inbox.isPending &&
    (!inbox.isError || inbox.data !== undefined) &&
    items.length === 0;

  return (
    <main className="mx-auto w-full max-w-3xl px-1 pb-10 md:px-6">
      <header className="flex flex-wrap items-start justify-between gap-4 py-6">
        <div className="flex items-start gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-primary/10 ring-1 ring-primary/20">
            <Bell className="size-5 text-primary" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              {t("title")}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("subtitle")}
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!online || busyIds.size > 0 || inbox.data === undefined}
          onClick={() => void run("read-all", markAllRead)}
        >
          {busyIds.has("read-all") ? (
            <LoaderCircle className="animate-spin" aria-hidden="true" />
          ) : (
            <CheckCheck aria-hidden="true" />
          )}
          <span>{t("markAllRead")}</span>
        </Button>
      </header>

      <PushDeviceControl key={sessionGeneration} />

      <div
        role="tablist"
        aria-label={t("title")}
        className="grid w-full grid-cols-3 items-stretch gap-1 rounded-xl border border-border/60 bg-muted/60 p-1 sm:flex sm:w-fit sm:rounded-full"
      >
        {filterIds.map((id) => {
          const active = filter === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setFilter(id)}
              className={cn(
                "min-h-11 min-w-0 rounded-lg px-1 py-1.5 text-sm font-medium transition-colors wrap-anywhere sm:rounded-full sm:px-4",
                active
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t(id)}
            </button>
          );
        })}
      </div>

      <div className="mt-4 flex flex-col gap-3">
        {!online && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("offline")}
          </p>
        )}
        {online && inbox.isPending && (
          <div
            role="status"
            aria-label={t("loading")}
            className="flex flex-col gap-3"
          >
            <span className="sr-only">{t("loading")}</span>
            {[0, 1, 2].map((index) => (
              <div
                key={index}
                className="flex items-start gap-3 rounded-2xl border border-border/60 bg-card p-4 shadow-sm"
              >
                <Skeleton className="size-9 shrink-0 rounded-xl" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
              </div>
            ))}
          </div>
        )}

        {online && inbox.isRefetchError && (
          <ReadRefreshStatus
            error={t("loadError")}
            onRetry={() => void refresh()}
          />
        )}

        {online && inbox.isError && inbox.data === undefined && (
          <Alert variant="destructive" className="rounded-2xl">
            <CircleAlert aria-hidden="true" />
            <AlertTitle>{t("loadError")}</AlertTitle>
            <AlertDescription className="mt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void refresh()}
              >
                <RefreshCw aria-hidden="true" />
                {t("retry")}
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {actionError?.sessionGeneration === sessionGeneration && (
          <Alert variant="destructive" className="rounded-2xl">
            <CircleAlert aria-hidden="true" />
            <AlertTitle>{actionError.message}</AlertTitle>
          </Alert>
        )}

        {showEmpty && (
          <div
            className="flex flex-col items-center rounded-2xl border border-dashed border-border bg-muted/40 px-6 py-12 text-center"
            data-testid="notifications-empty"
          >
            <div className="flex size-14 items-center justify-center rounded-2xl bg-primary/10 ring-1 ring-primary/20">
              <Inbox aria-hidden="true" className="size-7 text-primary" />
            </div>
            <h2 className="mt-5 text-lg font-semibold text-foreground">
              {t("empty")}
            </h2>
            {filter !== "all" ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="mt-4"
                onClick={() => setFilter("all")}
              >
                {t("showAll")}
              </Button>
            ) : null}
          </div>
        )}

        <ul className="flex flex-col gap-3">
          {items.map((item) => {
            const unread = item.readAt === null;
            const busyItem = busyIds.has(item.id);
            return (
              <li
                key={item.id}
                aria-label={item.title}
                ref={item.id === targetId ? noticeElement : undefined}
                tabIndex={item.id === targetId ? -1 : undefined}
                aria-current={item.id === targetId ? "true" : undefined}
                className={cn(
                  "rounded-2xl border bg-card p-4 shadow-sm transition-colors",
                  item.id === targetId && "ring-2 ring-ring outline-none",
                  unread
                    ? "border-primary/30 bg-primary/[0.03]"
                    : "border-border/60",
                )}
              >
                <div className="flex items-start gap-3">
                  <NoticeIcon kind={item.source.kind} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                      <p
                        className={cn(
                          "flex min-w-0 items-start gap-2 text-base leading-6 md:text-sm",
                          unread ? "font-semibold" : "font-medium",
                        )}
                      >
                        {unread ? (
                          <span
                            aria-hidden="true"
                            className="mt-2 size-2 shrink-0 rounded-full bg-primary"
                          />
                        ) : null}
                        <span className="break-words">
                          {item.source.kind === "unavailable"
                            ? t("unavailableNotice")
                            : item.title}
                        </span>
                      </p>
                      <time
                        dateTime={isoTime(item.createdAt)}
                        className="text-xs tabular-nums text-muted-foreground"
                      >
                        {formatTime(item.createdAt)}
                      </time>
                    </div>
                    {item.body && (
                      <p className="mt-1 whitespace-pre-wrap break-words text-sm text-muted-foreground">
                        {item.body}
                      </p>
                    )}
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {unread ? (
                        <Badge variant="outline">{t("unread")}</Badge>
                      ) : null}
                      {item.actionState === "pending" ? (
                        <Badge variant="secondary">{t("pending")}</Badge>
                      ) : null}
                      <div className="grid w-full grid-cols-2 gap-2 md:ml-auto md:flex md:w-auto md:flex-wrap md:gap-1">
                        {item.source.kind === "security-request" && (
                          <Button
                            asChild
                            variant="ghost"
                            size="sm"
                            className="col-span-2"
                          >
                            <Link to="/account">
                              <ShieldCheck aria-hidden="true" />
                              {t("openAccount")}
                            </Link>
                          </Button>
                        )}
                        {unread && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className={
                              item.archivedAt === null
                                ? undefined
                                : "col-span-2"
                            }
                            disabled={!online || busyItem}
                            onClick={() =>
                              void run(item.id, () =>
                                client.setRead(item.id, true),
                              )
                            }
                          >
                            {busyItem ? (
                              <LoaderCircle
                                className="animate-spin"
                                aria-hidden="true"
                              />
                            ) : (
                              <Check aria-hidden="true" />
                            )}
                            <span>{t("markRead")}</span>
                          </Button>
                        )}
                        {item.actionState === "pending" && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="col-span-2 max-md:order-first max-md:bg-accent max-md:text-accent-foreground"
                            disabled={!online || busyItem}
                            onClick={() =>
                              void run(item.id, () => client.resolve(item.id))
                            }
                          >
                            {busyItem ? (
                              <LoaderCircle
                                className="animate-spin"
                                aria-hidden="true"
                              />
                            ) : (
                              <CircleCheck aria-hidden="true" />
                            )}
                            <span>
                              {t(
                                item.source.kind === "admin-message"
                                  ? "acknowledge"
                                  : "resolve",
                              )}
                            </span>
                          </Button>
                        )}
                        {item.archivedAt === null && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className={unread ? undefined : "col-span-2"}
                            disabled={!online || busyItem}
                            onClick={() =>
                              void run(item.id, () => client.archive(item.id))
                            }
                          >
                            {busyItem ? (
                              <LoaderCircle
                                className="animate-spin"
                                aria-hidden="true"
                              />
                            ) : (
                              <Archive aria-hidden="true" />
                            )}
                            <span>{t("archive")}</span>
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
        {online && inbox.hasNextPage && (
          <div className="flex flex-col items-center gap-2 py-2">
            {inbox.isFetchNextPageError && (
              <p role="alert" className="text-sm text-destructive">
                {t("loadMoreError")}
              </p>
            )}
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={inbox.isFetching}
              onClick={() => void inbox.fetchNextPage({ cancelRefetch: false })}
            >
              {inbox.isFetchingNextPage && (
                <LoaderCircle className="animate-spin" aria-hidden="true" />
              )}
              {inbox.isFetchingNextPage
                ? t("loading")
                : inbox.isFetchNextPageError
                  ? t("retry")
                  : t("loadMore")}
            </Button>
          </div>
        )}
      </div>
    </main>
  );
}
