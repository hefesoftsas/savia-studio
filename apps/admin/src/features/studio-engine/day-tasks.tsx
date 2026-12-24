import { useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useLoadingDelay } from "@/components/admin/use-loading-delay";
import { Button } from "@/components/ui/button";
import { ArrowUpRight, FolderOpen } from "lucide-react";
import type { StudioObject, StudioRecord } from "@savia/studio-shared/metadata";
import { intlLocale, useAppLocale, useMessages } from "@/i18n/core";
import { isReadAccessDenied, isReadMissing } from "@/queries/read-state";
import { api, pluginApi } from "./api";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/components/admin/toast";
import { recordPath } from "./record-path";
import { collectionCapabilities } from "./collection-capabilities";
import { getStudioRuntime } from "./runtime";
import { OperationError, OperationPager, TaskPanel } from "./operations";
import { writePluginRoute } from "./plugin-route";
import { DayMeetingTasks } from "./day-meeting-tasks";

const messages = {
  complete: [
    "Marcar como completada",
    "Mark as complete",
    "Marcar como concluída",
  ],
  reopen: ["Volver a pendiente", "Mark as pending", "Marcar como pendente"],
  failed: [
    "No se pudo guardar el estado. Actualiza las tareas y vuelve a intentarlo.",
    "Could not save the status. Refresh the tasks and try again.",
    "Não foi possível salvar o estado. Atualize as tarefas e tente novamente.",
  ],
  pending: ["Pendiente", "Pending", "Pendente"],
  done: ["Completada", "Completed", "Concluída"],
  overdue: ["Vencida", "Overdue", "Atrasada"],
  empty: [
    "No hay tareas para este filtro.",
    "No tasks match this filter.",
    "Nenhuma tarefa corresponde a este filtro.",
  ],
  loading: ["Consultando tareas…", "Loading tasks…", "Carregando tarefas…"],
  task: ["Tarea", "Task", "Tarefa"],
  source: [
    "Abrir tareas del plugin",
    "Open plugin tasks",
    "Abrir tarefas do plugin",
  ],
  project: ["Abrir proyecto", "Open project", "Abrir projeto"],
  open: [
    "Ver tareas del proyecto",
    "View project tasks",
    "Ver tarefas do projeto",
  ],
} as const;

type TaskSource = StudioObject & { pluginId: string };
export function DayTasks({ objects }: { objects: TaskSource[] }) {
  const [status, setStatus] = useState("pending");
  const sources = objects.filter(
    ({ name, config }) =>
      /(^|_)tasks$/.test(name) &&
      ["title", "due_date", "completed"].every((key) =>
        Object.hasOwn(config.fields, key),
      ),
  );
  return (
    <>
      <TaskPanel status={status} onStatusChange={setStatus} />
      <DayMeetingTasks status={status} />
      {sources.map((source) => (
        <PluginTasks
          key={source.name + ":" + status}
          status={status}
          source={source}
        />
      ))}
    </>
  );
}

function TenderCompletion({
  row,
  collection,
}: {
  row: StudioRecord;
  collection: string;
}) {
  const t = useMessages(messages);
  const client = useQueryClient();
  const { tenantId, sessionGeneration } = getStudioRuntime();
  const completed = row.completed === true;
  const change = useMutation({
    mutationFn: async (next: boolean) => {
      const result = await pluginApi<{ data: StudioRecord }>(
        recordPath(collection, row.id),
        "PATCH",
        { completed: next, _version: row._version },
      );
      if (result.data?.id !== row.id || result.data.completed !== next)
        throw new Error("Task update was not confirmed");
    },
    retry: false,
    onError: () => {
      toast.error(t("failed"));
    },
    onSettled: () =>
      client.invalidateQueries({
        queryKey: [
          "operational-tasks",
          tenantId,
          sessionGeneration,
          collection,
        ],
      }),
  });
  const action = t(completed ? "reopen" : "complete");
  return (
    <Checkbox
      className="size-5 ml-1"
      checked={completed}
      disabled={change.isPending}
      aria-busy={change.isPending}
      aria-label={action + " · " + (row.title || t("task"))}
      title={action}
      onCheckedChange={(next) => {
        if (
          !change.isPending &&
          typeof next === "boolean" &&
          next !== completed
        )
          change.mutate(next);
      }}
    />
  );
}

function PluginTasks({
  status,
  source,
}: {
  status: string;
  source: TaskSource;
}) {
  const { name: taskObject, label, pluginId } = source;
  const tender =
    pluginId === "procurement.licitaciones" &&
    taskObject === "procurement_project_tasks";
  const [page, setPage] = useState(1);
  const t = useMessages(messages);
  const locale = intlLocale(useAppLocale());
  const { tenantId, sessionGeneration } = getStudioRuntime();
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: tender ? "America/Bogota" : undefined,
  }).format(new Date());
  const params = new URLSearchParams({
    page: String(page),
    perPage: "20",
    sort: "due_date",
    order: "ASC",
  });
  if (status) {
    params.set(
      "filters",
      JSON.stringify({
        logic: "and",
        conditions: [
          { field: "completed", op: "eq", value: status === "done" },
          ...(status === "overdue"
            ? [
                { field: "due_date", op: "lt", value: today },
                { field: "due_date", op: "gt", value: "" },
              ]
            : []),
        ],
      }),
    );
  }
  const readTasks = tender ? pluginApi : api;
  const query = useQuery({
    queryKey: [
      "operational-tasks",
      tenantId,
      sessionGeneration,
      taskObject,
      params.toString(),
    ],
    queryFn: ({ signal }) =>
      readTasks<{ data: StudioRecord[]; total: number }>(
        `/records/${encodeURIComponent(taskObject)}?${params}`,
        "GET",
        undefined,
        { signal },
      ),
    meta: { discardOnNotFound: true },
  });
  const showLoading = useLoadingDelay(query.isPending);
  if (
    (query.isPending && !showLoading) ||
    isReadAccessDenied(query.error) ||
    isReadMissing(query.error)
  )
    return null;
  const url = new URL(window.location.href);
  url.hash =
    "/studio" + (tenantId === undefined ? "" : "?tenantId=" + tenantId);
  return (
    <section className="op-section" aria-label={label}>
      <div className="op-section-title">
        <h3>{label}</h3>
      </div>
      {query.isPending ? (
        <p role="status">{t("loading")}</p>
      ) : query.error ? (
        <OperationError error={query.error} retry={() => query.refetch()} />
      ) : !query.data?.data.length ? (
        <p className="op-muted">{t("empty")}</p>
      ) : (
        <ul className="divide-y">
          {query.data.data.map((row) => {
            const due =
              typeof row.due_date === "string" &&
              /^\d{4}-\d{2}-\d{2}$/.test(row.due_date) &&
              Number.isFinite(Date.parse(row.due_date))
                ? row.due_date
                : undefined;
            const state =
              row.completed === true
                ? "done"
                : due && due < today
                  ? "overdue"
                  : "pending";
            const projectId =
              tender &&
              typeof row.project_id === "string" &&
              /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(
                row.project_id,
              )
                ? row.project_id
                : undefined;
            const href = writePluginRoute(
              url.href,
              pluginId,
              projectId ? { section: "tasks", projectId } : {},
              taskObject,
            );
            const projectHref = projectId
              ? writePluginRoute(
                  url.href,
                  pluginId,
                  { section: "project", projectId },
                  "procurement_projects",
                ).hash
              : undefined;
            return (
              <li
                key={row.id}
                className="flex flex-wrap items-center gap-x-3 py-2"
              >
                {projectId &&
                  collectionCapabilities(source).update &&
                  Number.isSafeInteger(row._version) &&
                  (row._version ?? 0) > 0 &&
                  typeof row.completed === "boolean" && (
                    <TenderCompletion collection={taskObject} row={row} />
                  )}
                <a
                  href={href.hash}
                  className="flex min-w-0 flex-[1_1_16rem] items-center gap-3 rounded-md px-2 py-2 hover:bg-muted"
                  title={t(projectId ? "open" : "source")}
                >
                  <span className="min-w-0 flex-1 break-words font-medium">
                    {(typeof row.title === "string" && row.title) || t("task")}
                  </span>
                  <span className="text-right text-sm">
                    <span
                      className={
                        state === "overdue"
                          ? "text-destructive"
                          : "text-muted-foreground"
                      }
                    >
                      {t(state)}
                    </span>
                    {due && (
                      <time className="block" dateTime={due}>
                        {new Date(due).toLocaleDateString(locale, {
                          timeZone: "UTC",
                        })}
                      </time>
                    )}
                  </span>
                  <ArrowUpRight size={16} aria-hidden />
                </a>
                {projectHref && (
                  <Button
                    asChild
                    variant="outline"
                    size="sm"
                    className="ml-auto"
                  >
                    <a href={projectHref}>
                      <FolderOpen aria-hidden="true" />
                      {t("project")}
                    </a>
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!query.error && query.data && query.data.total > 20 && (
        <OperationPager page={page} total={query.data.total} onPage={setPage} />
      )}
    </section>
  );
}
