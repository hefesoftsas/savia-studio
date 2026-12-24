import { useEffect, useMemo, useRef, useState } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { ApiClient } from "@/api/api-client";
import type { AssistantActiveTenant } from "@/api/assistant-configuration-client";
import { Button } from "@/components/ui/button";
import { useOptionalAppServices } from "@/features/assistant/assistant-context";
import { useWorkspaceOptionAvailability } from "@/features/workspace-options/workspace-option-availability";
import { useCurrentTenant } from "@/features/tenants/use-current-tenant";
import { useSessionGeneration } from "@/auth/session-scope";
import { useSessionReadsPaused } from "@/auth/logout-progress";
import { isReadAccessDenied, isReadMissing } from "@/queries/read-state";
import { intlLocale, useAppLocale, useMessages } from "@/i18n/core";
import { meetingFollowUpMessages } from "@/i18n/locales/meeting-follow-up";
import {
  CompanionSessionsClient,
  type MeetingTask,
} from "@/features/companion/sessions-client";
import { getStudioRuntime } from "./runtime";

type DayTask = MeetingTask & { sessionId: string; sessionName: string };
type TaskPage = { tasks: DayTask[]; cursor: string | null };

/** The private account API is only read while the current workspace enables it. */
export function DayMeetingTasks({ status }: { status: string }) {
  const services = useOptionalAppServices();
  const availability = useWorkspaceOptionAvailability();
  const paused = useSessionReadsPaused();
  if (!services || paused || !availability?.data) return null;
  return <ScopedMeetingTasks status={status} api={services.apiClient} />;
}

function ScopedMeetingTasks({
  status,
  api,
}: {
  status: string;
  api: NonNullable<ReturnType<typeof useOptionalAppServices>>["apiClient"];
}) {
  const tenant = useCurrentTenant();
  const generation = useSessionGeneration();
  const runtimeTenant = getStudioRuntime().tenantId;
  const client = useMemo(() => new CompanionSessionsClient(api), [api]);
  const availability = useWorkspaceOptionAvailability();
  if (
    tenant.isLoading ||
    typeof runtimeTenant !== "number" ||
    !Number.isSafeInteger(runtimeTenant) ||
    runtimeTenant <= 0
  )
    return null;
  if (tenant.isDedicated) {
    if (
      tenant.scopeStatus !== "resolved" ||
      tenant.id !== runtimeTenant ||
      availability?.data?.["companion-recordings"] !== true
    )
      return null;
    return (
      <MeetingTaskList
        key={JSON.stringify([generation, runtimeTenant])}
        client={client}
        scope={[generation, runtimeTenant]}
        status={status}
      />
    );
  }
  if (tenant.scopeStatus !== "platform" || tenant.id !== null) return null;
  return (
    <SharedHostMeetingTasks
      key={JSON.stringify([generation, runtimeTenant])}
      api={api}
      client={client}
      generation={generation}
      tenantId={runtimeTenant}
      status={status}
    />
  );
}

class WorkspaceChanged extends Error {}

async function verifyActiveWorkspace(
  api: ApiClient,
  tenantId: number,
  signal: AbortSignal,
) {
  const active = await api.get<AssistantActiveTenant>(
    "/v1/assistant/active-tenant",
    { signal },
  );
  if (
    active.activeTenantId !== tenantId ||
    !Array.isArray(active.tenants) ||
    !active.tenants.some((tenant) => tenant.id === tenantId)
  )
    throw new WorkspaceChanged();
}

function SharedHostMeetingTasks({
  api,
  client,
  generation,
  tenantId,
  status,
}: {
  api: ApiClient;
  client: CompanionSessionsClient;
  generation: number;
  tenantId: number;
  status: string;
}) {
  const queryClient = useQueryClient();
  const key = ["meeting-active-workspace", generation] as const;
  const active = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      api.get<AssistantActiveTenant>("/v1/assistant/active-tenant", { signal }),
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    retry: false,
  });
  useEffect(() => {
    const changed = () => {
      void queryClient.resetQueries({
        queryKey: ["meeting-active-workspace", generation],
        exact: true,
      });
    };
    window.addEventListener("savia:active-tenant-changed", changed);
    return () =>
      window.removeEventListener("savia:active-tenant-changed", changed);
  }, [generation, queryClient]);
  if (
    active.isFetching ||
    active.isError ||
    active.data?.activeTenantId !== tenantId ||
    !Array.isArray(active.data.tenants) ||
    !active.data.tenants.some((tenant) => tenant.id === tenantId)
  )
    return null;
  return (
    <EnabledSharedMeetingTasks
      api={api}
      client={client}
      generation={generation}
      tenantId={tenantId}
      status={status}
    />
  );
}

function EnabledSharedMeetingTasks({
  api,
  client,
  generation,
  tenantId,
  status,
}: {
  api: ApiClient;
  client: CompanionSessionsClient;
  generation: number;
  tenantId: number;
  status: string;
}) {
  const availability = useQuery({
    queryKey: ["meeting-workspace-availability", generation, tenantId],
    queryFn: ({ signal }) =>
      api.get<{ data: { "companion-recordings": boolean } }>(
        `/v1/workspace-options?tenantId=${tenantId}`,
        { signal },
      ),
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
  if (
    availability.isFetching ||
    availability.isError ||
    availability.data?.data["companion-recordings"] !== true
  )
    return null;
  return (
    <MeetingTaskList
      client={client}
      scope={[generation, tenantId]}
      status={status}
      sharedWorkspace={{ api, tenantId, generation }}
    />
  );
}

function MeetingTaskList({
  client,
  scope,
  status,
  sharedWorkspace,
}: {
  client: CompanionSessionsClient;
  scope: readonly (number | null | undefined)[];
  status: string;
  sharedWorkspace?: { api: ApiClient; tenantId: number; generation: number };
}) {
  const t = useMessages(meetingFollowUpMessages);
  const locale = intlLocale(useAppLocale());
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
    },
    [],
  );
  const key = ["meeting-tasks", ...scope] as const;
  const query = useInfiniteQuery({
    queryKey: key,
    queryFn: async ({ pageParam, signal }) => {
      if (sharedWorkspace)
        await verifyActiveWorkspace(
          sharedWorkspace.api,
          sharedWorkspace.tenantId,
          signal,
        );
      const page = await client.listTasks(pageParam, signal);
      if (sharedWorkspace)
        await verifyActiveWorkspace(
          sharedWorkspace.api,
          sharedWorkspace.tenantId,
          signal,
        );
      return page;
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.cursor ?? undefined,
    retry: false,
  });
  const today = new Intl.DateTimeFormat("sv-SE").format(new Date());
  const rows = (query.data?.pages.flatMap((page) => page.tasks) ?? []).filter(
    (task) => {
      if (status === "done") return task.completed;
      if (status === "pending") return !task.completed;
      if (status === "overdue")
        return !task.completed && Boolean(task.dueDate && task.dueDate < today);
      return true;
    },
  );
  const complete = async (task: DayTask) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(false);
    try {
      if (sharedWorkspace)
        await verifyActiveWorkspace(
          sharedWorkspace.api,
          sharedWorkspace.tenantId,
          controller.signal,
        );
      const result = await client.completeTask(
        task.sessionId,
        task.id,
        !task.completed,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (result.id !== task.id || result.completed !== !task.completed)
        throw new Error("Unconfirmed task status");
      queryClient.setQueryData<{ pages: TaskPage[]; pageParams: unknown[] }>(
        key,
        (data) =>
          data && {
            ...data,
            pages: data.pages.map((page) => ({
              ...page,
              tasks: page.tasks.map((item) =>
                item.id === result.id && item.sessionId === task.sessionId
                  ? { ...item, ...result }
                  : item,
              ),
            })),
          },
      );
      await queryClient.invalidateQueries({ queryKey: key });
    } catch (failure) {
      if (failure instanceof WorkspaceChanged && sharedWorkspace) {
        void queryClient.resetQueries({
          queryKey: ["meeting-active-workspace", sharedWorkspace.generation],
          exact: true,
        });
      } else if (!controller.signal.aborted) setError(true);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      if (request.current === controller) request.current = null;
    }
  };
  if (
    query.error instanceof WorkspaceChanged ||
    isReadAccessDenied(query.error) ||
    isReadMissing(query.error)
  )
    return null;
  return (
    <section className="op-section" aria-label={t("Meeting tasks")}>
      <div className="op-section-title">
        <h3>{t("Private meeting tasks")}</h3>
      </div>
      {query.isPending ? (
        <p role="status">{t("Loading meeting tasks…")}</p>
      ) : null}
      {query.isError && !query.data && (
        <p role="alert" className="text-sm">
          {t("Could not load meeting tasks.")}{" "}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void query.refetch()}
          >
            {t("Retry")}
          </Button>
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t("Could not save the task. Try again.")}
        </p>
      )}
      {!query.isPending &&
        !query.isError &&
        rows.length === 0 &&
        !query.hasNextPage && (
          <p className="op-muted">{t("No meeting tasks match this filter.")}</p>
        )}
      {rows.length > 0 && (
        <ul className="divide-y">
          {rows.map((task) => {
            const overdue =
              !task.completed && Boolean(task.dueDate && task.dueDate < today);
            return (
              <li
                key={task.sessionId + ":" + task.id}
                className="flex flex-wrap items-center gap-3 py-2"
              >
                <input
                  type="checkbox"
                  className="size-5 accent-primary"
                  checked={task.completed}
                  disabled={busy}
                  aria-label={`${t(task.completed ? "Reopen task" : "Mark as complete")} · ${task.title}`}
                  onChange={() => void complete(task)}
                />
                <div className="min-w-0 flex-1">
                  <p className="break-words font-medium">{task.title}</p>
                  <a
                    className="text-sm text-primary underline"
                    href={`#/companion-recordings?tab=sessions&session=${encodeURIComponent(task.sessionId)}`}
                  >
                    {t("Open meeting")} · {task.sessionName}
                  </a>
                </div>
                <div className="text-right text-sm text-muted-foreground">
                  <span className={overdue ? "text-destructive" : undefined}>
                    {t(
                      task.completed
                        ? "Completed"
                        : overdue
                          ? "Overdue"
                          : "Pending",
                    )}
                  </span>
                  {task.dueDate && (
                    <time className="block" dateTime={task.dueDate}>
                      {new Date(task.dueDate + "T00:00:00Z").toLocaleDateString(
                        locale,
                        { timeZone: "UTC" },
                      )}
                    </time>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {query.isFetchNextPageError && (
        <p role="alert" className="text-sm text-destructive">
          {t("Could not load meeting tasks.")}
        </p>
      )}
      {query.hasNextPage && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {t(
            query.isFetchingNextPage
              ? "Loading meeting tasks…"
              : "Load more meeting tasks",
          )}
        </Button>
      )}
    </section>
  );
}
