import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useMessages } from "@/i18n/core";
import { meetingFollowUpMessages } from "@/i18n/locales/meeting-follow-up";
import type {
  CompanionSessionsClient,
  MeetingTask,
  RecordingSession,
} from "./sessions-client";

type Draft = { origin: string; title: string; dueDate: string };

function timestamp(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  return [Math.floor(whole / 3600), Math.floor((whole % 3600) / 60), whole % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

function validDate(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
    ? value
    : "";
}

export function MeetingFollowUp({
  session,
  client,
  onTasksChange,
  onSeek,
}: {
  session: RecordingSession;
  client: CompanionSessionsClient;
  onTasksChange: (tasks: MeetingTask[]) => void;
  onSeek: (seconds: number) => void;
}) {
  const t = useMessages(meetingFollowUpMessages);
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [created, setCreated] = useState(false);
  const request = useRef<AbortController | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    setDraft(null);
    setBusy(false);
    setError(false);
    setCreated(false);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [session.id]);

  const tasks = session.tasks ?? [];
  const linked = new Set(tasks.map((task) => task.origin));
  const review = (
    origin: string,
    title: string,
    dueDate: string | null = null,
  ) => {
    returnFocus.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setError(false);
    setCreated(false);
    setDraft({
      origin,
      title: title.slice(0, 240),
      dueDate: validDate(dueDate),
    });
  };
  const save = async () => {
    if (
      !draft ||
      !draft.title.trim() ||
      draft.title.trim().length > 240 ||
      request.current
    )
      return;
    if (draft.dueDate && !validDate(draft.dueDate)) {
      setError(true);
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(false);
    try {
      const task = await client.createTask(
        session.id,
        {
          origin: draft.origin,
          title: draft.title.trim(),
          dueDate: draft.dueDate || null,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (!task.id || task.origin !== draft.origin)
        throw new Error("Unconfirmed task");
      onTasksChange([
        ...tasks.filter(
          (item) => item.id !== task.id && item.origin !== task.origin,
        ),
        task,
      ]);
      setDraft(null);
      setCreated(true);
      void queryClient.invalidateQueries({ queryKey: ["meeting-tasks"] });
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      if (request.current === controller) request.current = null;
    }
  };
  const complete = async (task: MeetingTask) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(false);
    setCreated(false);
    try {
      const result = await client.completeTask(
        session.id,
        task.id,
        !task.completed,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (result.id !== task.id || result.completed !== !task.completed)
        throw new Error("Unconfirmed task status");
      onTasksChange(
        tasks.map((item) =>
          item.id === result.id ? { ...item, ...result } : item,
        ),
      );
      void queryClient.invalidateQueries({ queryKey: ["meeting-tasks"] });
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      if (request.current === controller) request.current = null;
    }
  };

  const markers = session.markers ?? [];
  const actions = session.job.summary?.actions ?? [];
  const runId = session.job.runId;
  if (!markers.length && !actions.length && !tasks.length) return null;
  return (
    <section
      className="mt-6 space-y-5 border-t pt-5"
      aria-label={t("Meeting follow-up")}
    >
      <h3 ref={heading} tabIndex={-1} className="text-lg font-medium">
        {t("Meeting follow-up")}
      </h3>
      {markers.length > 0 && (
        <div className="space-y-2">
          <h4 className="font-medium">{t("Meeting markers")}</h4>
          <ul className="space-y-2">
            {markers.map((marker) => {
              const origin = `marker:${marker.id}`;
              const time = timestamp(marker.atSeconds);
              return (
                <li
                  key={marker.id}
                  className="flex flex-wrap items-start gap-2 rounded-md border p-3"
                >
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={t("Play from %{time}", { time })}
                    onClick={() => onSeek(marker.atSeconds)}
                  >
                    {time}
                  </Button>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">
                      {t(
                        marker.kind === "task"
                          ? "Task marker"
                          : marker.kind === "decision"
                            ? "Decision"
                            : "Note",
                      )}
                    </p>
                    <p className="break-words whitespace-pre-wrap text-sm">
                      {marker.text}
                    </p>
                  </div>
                  {marker.kind === "task" &&
                    (linked.has(origin) ? (
                      <span className="text-sm text-muted-foreground">
                        {t("Task created")}
                      </span>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => review(origin, marker.text)}
                      >
                        {t("Review as task")}
                      </Button>
                    ))}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {actions.length > 0 && (
        <div className="space-y-2">
          <h4 className="font-medium">{t("Suggested actions")}</h4>
          <ul className="space-y-2">
            {actions.map((action, index) => {
              const origin = `action:${runId}:${index}`;
              return (
                <li
                  key={index}
                  className="flex flex-wrap items-start gap-2 rounded-md border p-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="break-words whitespace-pre-wrap text-sm">
                      {action.description}
                    </p>
                    {(action.owner || action.dueDate) && (
                      <p className="text-sm text-muted-foreground">
                        {[action.owner, action.dueDate]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    )}
                  </div>
                  {runId &&
                    (linked.has(origin) ? (
                      <span className="text-sm text-muted-foreground">
                        {t("Task created")}
                      </span>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          review(origin, action.description, action.dueDate)
                        }
                      >
                        {t("Review as task")}
                      </Button>
                    ))}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {tasks.length > 0 && (
        <div className="space-y-2">
          <h4 className="font-medium">{t("Private meeting tasks")}</h4>
          <ul className="divide-y">
            {tasks.map((task) => (
              <li key={task.id} className="py-2">
                <label className="flex items-start gap-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1 size-4 accent-primary"
                    checked={task.completed}
                    disabled={busy}
                    onChange={() => void complete(task)}
                    aria-label={`${t(task.completed ? "Reopen task" : "Mark as complete")} · ${task.title}`}
                  />
                  <span className="min-w-0 break-words">
                    {task.title}
                    {task.dueDate && (
                      <time
                        className="block text-muted-foreground"
                        dateTime={task.dueDate}
                      >
                        {task.dueDate}
                      </time>
                    )}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && !draft && (
        <p role="alert" className="text-sm text-destructive">
          {t("Could not save the task. Try again.")}
        </p>
      )}
      {created && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("Task created")}
        </p>
      )}
      <Dialog
        open={Boolean(draft)}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setDraft(null);
            setError(false);
          }
        }}
      >
        {draft && (
          <DialogContent
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const target = returnFocus.current?.isConnected
                ? returnFocus.current
                : heading.current;
              target?.focus();
            }}
          >
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <DialogHeader>
                <DialogTitle>{t("Review private task")}</DialogTitle>
                <DialogDescription>
                  {t("Only you can see this task in My Day.")}
                </DialogDescription>
              </DialogHeader>
              <label className="block space-y-1 text-sm">
                <span>{t("Task title")}</span>
                <Input
                  required
                  maxLength={240}
                  value={draft.title}
                  disabled={busy}
                  onChange={(event) =>
                    setDraft({ ...draft, title: event.target.value })
                  }
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span>{t("Due date (optional)")}</span>
                <Input
                  type="date"
                  value={draft.dueDate}
                  disabled={busy}
                  onChange={(event) =>
                    setDraft({ ...draft, dueDate: event.target.value })
                  }
                />
              </label>
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {t("Could not save the task. Try again.")}
                </p>
              )}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setDraft(null);
                    setError(false);
                  }}
                >
                  {t("Cancel")}
                </Button>
                <Button type="submit" disabled={busy || !draft.title.trim()}>
                  {t(busy ? "Creating task…" : "Create task")}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}
