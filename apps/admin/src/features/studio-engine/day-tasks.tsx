import { useState } from "react";
import { getSessionGeneration } from "@/auth/session-scope";
import { getSessionReadsPaused } from "@/auth/logout-progress";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useLoadingDelay } from "@/components/admin/use-loading-delay";
import { Button } from "@/components/ui/button";
import { ArrowUpRight, FolderOpen } from "lucide-react";
import type { StudioObject, StudioRecord } from "@savia/studio-shared/metadata";
import {
  storeDayTaskSchema,
  type StoreDayTask,
} from "@savia/studio-shared/day-task-contract";
import { isCivilDate, localTimeZone } from "@savia/studio-shared/civil-date";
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
import { useTaskCivilDay } from "./use-task-civil-day";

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
  parent: [
    "Abrir registro relacionado",
    "Open related record",
    "Abrir registro relacionado",
  ],
  open: [
    "Ver tareas del proyecto",
    "View project tasks",
    "Ver tarefas do projeto",
  ],
} as const;

type TaskSource = StudioObject & { pluginId: string };
type Screen = {
  object?: string;
  view?: string;
  dayTask?: unknown;
  dayTaskWritableFields?: string[];
};
type Extension = {
  manifest?: { id: string };
  store?: boolean;
  builtIn?: boolean;
  installed?: { enabled: boolean } | null;
  screens?: Screen[];
};

function validMapping(source: TaskSource, task: StoreDayTask): boolean {
  const fields = source.config.fields;
  const title = fields[task.titleField];
  const due = fields[task.dueField];
  const completed = fields[task.completedField];
  return (
    new Set([task.titleField, task.dueField, task.completedField]).size === 3 &&
    Boolean(
      title &&
      ["Textbox", "Textarea"].includes(title.type) &&
      due &&
      due.type === "DateControl" &&
      !due.config?.dateTime &&
      completed &&
      completed.type === "Toggle",
    )
  );
}

function mappingFor(
  source: TaskSource,
  screen: Screen,
): StoreDayTask | undefined {
  if (screen.dayTask !== undefined) {
    const parsed = storeDayTaskSchema.safeParse(screen.dayTask);
    return parsed.success && validMapping(source, parsed.data)
      ? parsed.data
      : undefined;
  }
  // Existing plugins keep their original conventions and procurement behavior.
  if (!/(^|_)tasks$/.test(source.name)) return undefined;
  const legacy: StoreDayTask = {
    titleField: "title",
    dueField: "due_date",
    completedField: "completed",
    ...(source.pluginId === "procurement.licitaciones" &&
    source.name === "procurement_project_tasks"
      ? { timeZone: "America/Bogota", completion: "toggle" as const }
      : {}),
  };
  return validMapping(source, legacy) ? legacy : undefined;
}

export function DayTasks({ objects }: { objects: TaskSource[] }) {
  const [status, setStatus] = useState("pending");
  const { tenantId, sessionGeneration } = getStudioRuntime();
  // Share the screen catalog query used by Studio. Its contents come from the
  // authenticated workspace and include field-level restrictions when scoped.
  const extensions = useQuery({
    queryKey: ["extension-client-screens", tenantId],
    queryFn: () => api<{ data: Extension[] }>("/extensions"),
    enabled: objects.length > 0,
    staleTime: 60_000,
  });
  const entries = Array.isArray(extensions.data?.data)
    ? extensions.data.data
    : [];
  const sources = objects.flatMap((source) => {
    if (!collectionCapabilities(source).read) return [];
    const extension = entries.find(
      (entry) =>
        entry.store === true &&
        !entry.builtIn &&
        entry.installed?.enabled === true &&
        entry.manifest?.id === source.pluginId,
    );
    const matchingScreens = Array.isArray(extension?.screens)
      ? extension.screens.filter(
          (item) => item.object === source.name && item.view === "records",
        )
      : [];
    if (matchingScreens.length !== 1) return [];
    const screen = matchingScreens[0];
    const task = mappingFor(source, screen);
    if (!task) return [];
    const parent =
      task.parent &&
      objects.find(
        (candidate) =>
          candidate.pluginId === source.pluginId &&
          candidate.name === task.parent!.collection &&
          collectionCapabilities(candidate).read,
      );
    const link = task.parent && source.config.fields[task.parent.field];
    const safeParent =
      parent &&
      link?.type === "Dropdown" &&
      link.config?.relation === parent.name &&
      !link.config?.multiple
        ? parent
        : undefined;
    const field = source.config.fields[task.completedField];
    const canComplete = Boolean(
      screen &&
      task.completion === "toggle" &&
      collectionCapabilities(source).update &&
      field?.type === "Toggle" &&
      !field.readOnly &&
      !field.computedValue &&
      !field.config?.formula &&
      (screen.dayTaskWritableFields === undefined ||
        screen.dayTaskWritableFields.includes(task.completedField)),
    );
    const legacyTenderParent =
      screen.dayTask === undefined &&
      source.pluginId === "procurement.licitaciones" &&
      source.name === "procurement_project_tasks" &&
      !task.parent &&
      objects.some(
        (candidate) =>
          candidate.pluginId === source.pluginId &&
          candidate.name === "procurement_projects" &&
          collectionCapabilities(candidate).read,
      );
    return [
      {
        source,
        task,
        parent: safeParent,
        canComplete,
        declared: screen?.dayTask !== undefined,
        legacyTenderParent,
      },
    ];
  });
  return (
    <>
      <TaskPanel status={status} onStatusChange={setStatus} />
      <DayMeetingTasks status={status} />
      {sources.map(
        ({
          source,
          task,
          parent,
          canComplete,
          declared,
          legacyTenderParent,
        }) => (
          <PluginTasks
            key={source.pluginId + ":" + source.name + ":" + status}
            status={status}
            source={source}
            task={task}
            parent={parent}
            canComplete={canComplete}
            declared={declared}
            legacyTenderParent={legacyTenderParent}
            sessionGeneration={sessionGeneration}
          />
        ),
      )}
    </>
  );
}

function TaskCompletion({
  row,
  collection,
  field,
  pluginId,
}: {
  row: StudioRecord;
  collection: string;
  field: string;
  pluginId: string;
}) {
  const t = useMessages(messages);
  const client = useQueryClient();
  const runtime = getStudioRuntime();
  const generation = getSessionGeneration();
  const { tenantId, sessionGeneration, apiBasePath } = runtime;
  const completed = row[field] === true;
  const change = useMutation({
    mutationFn: async (next: boolean) => {
      if (
        runtime !== getStudioRuntime() ||
        generation !== getSessionGeneration() ||
        getSessionReadsPaused()
      )
        throw new Error("The workspace session changed.");
      const result = await pluginApi<{ data: StudioRecord }>(
        recordPath(collection, row.id),
        "PATCH",
        {
          [field]: next,
          _version: row._version,
        },
      );
      if (
        result.data?.id !== row.id ||
        result.data[field] !== next ||
        !Number.isSafeInteger(result.data._version) ||
        (result.data._version ?? 0) <= (row._version ?? 0)
      )
        throw new Error("Task update was not confirmed");
    },
    retry: false,
    onError: () => toast.error(t("failed")),
    onSettled: () =>
      client.invalidateQueries({
        queryKey: [
          "operational-tasks",
          tenantId,
          sessionGeneration,
          collection,
          pluginId,
          apiBasePath,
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
      aria-label={action}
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

function recordUrl(base: URL, id: string): string {
  const url = new URL(base);
  if (url.hash.startsWith("#/")) {
    const route = new URL(url.hash.slice(1), url.origin);
    route.searchParams.set("view", "records");
    route.searchParams.set("record", id);
    url.hash = route.pathname + route.search;
    return url.hash;
  }
  url.searchParams.set("view", "records");
  url.searchParams.set("record", id);
  return url.href;
}

function PluginTasks({
  status,
  source,
  task,
  parent,
  canComplete,
  declared,
  legacyTenderParent,
  sessionGeneration,
}: {
  status: string;
  source: TaskSource;
  task: StoreDayTask;
  parent?: TaskSource;
  canComplete: boolean;
  declared: boolean;
  legacyTenderParent: boolean;
  sessionGeneration?: number;
}) {
  const { name: taskObject, label, pluginId } = source;
  const tender =
    !declared &&
    pluginId === "procurement.licitaciones" &&
    taskObject === "procurement_project_tasks" &&
    !task.parent;
  const [page, setPage] = useState(1);
  const t = useMessages(messages);
  const locale = intlLocale(useAppLocale());
  const { tenantId, apiBasePath } = getStudioRuntime();
  const today = useTaskCivilDay(task.timeZone ?? localTimeZone());
  const params = new URLSearchParams({
    page: String(page),
    perPage: "20",
    sort: task.dueField,
    order: "ASC",
  });
  if (status)
    params.set(
      "filters",
      JSON.stringify({
        logic: "and",
        conditions: [
          { field: task.completedField, op: "eq", value: status === "done" },
          ...(status === "overdue"
            ? [
                { field: task.dueField, op: "lt", value: today },
                { field: task.dueField, op: "gt", value: "" },
              ]
            : []),
        ],
      }),
    );
  const query = useQuery({
    queryKey: [
      "operational-tasks",
      tenantId,
      sessionGeneration,
      taskObject,
      pluginId,
      apiBasePath,
      params.toString(),
    ],
    queryFn: ({ signal }) =>
      (tender || declared ? pluginApi : api)<{
        data: StudioRecord[];
        total: number;
      }>(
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
            const due = isCivilDate(row[task.dueField])
              ? (row[task.dueField] as string)
              : undefined;
            const completed = row[task.completedField];
            const state =
              completed === true
                ? "done"
                : due && due < today
                  ? "overdue"
                  : "pending";
            const title =
              typeof row[task.titleField] === "string"
                ? String(row[task.titleField])
                : t("task");
            const projectId =
              tender &&
              legacyTenderParent &&
              typeof row.project_id === "string" &&
              /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(
                row.project_id,
              )
                ? row.project_id
                : undefined;
            const parentId =
              parent &&
              task.parent &&
              typeof row[task.parent.field] === "string" &&
              /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(
                String(row[task.parent.field]),
              )
                ? String(row[task.parent.field])
                : undefined;
            const href = writePluginRoute(
              url.href,
              pluginId,
              projectId ? { section: "tasks", projectId } : {},
              taskObject,
            ).hash;
            const projectHref = projectId
              ? writePluginRoute(
                  url.href,
                  pluginId,
                  { section: "project", projectId },
                  "procurement_projects",
                ).hash
              : undefined;
            const parentHref =
              parentId && parent
                ? recordUrl(
                    writePluginRoute(url.href, pluginId, {}, parent.name),
                    parentId,
                  )
                : undefined;
            return (
              <li
                key={row.id}
                className="flex flex-wrap items-center gap-x-3 py-2"
              >
                {canComplete &&
                  typeof completed === "boolean" &&
                  Number.isSafeInteger(row._version) &&
                  (row._version ?? 0) > 0 && (
                    <TaskCompletion
                      row={row}
                      collection={taskObject}
                      field={task.completedField}
                      pluginId={pluginId}
                    />
                  )}
                <a
                  href={href}
                  className="flex min-w-0 flex-[1_1_16rem] items-center gap-3 rounded-md px-2 py-2 hover:bg-muted"
                  title={t(projectId ? "open" : "source")}
                >
                  <span className="min-w-0 flex-1 break-words font-medium">
                    {title}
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
                {(projectHref || parentHref) && (
                  <Button
                    asChild
                    variant="outline"
                    size="sm"
                    className="ml-auto"
                  >
                    <a href={projectHref ?? parentHref}>
                      <FolderOpen aria-hidden="true" />
                      {t(projectHref ? "project" : "parent")}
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
