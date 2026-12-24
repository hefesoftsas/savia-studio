import { z } from "@hono/zod-openapi";
import { CompanionError } from "./service";

export const webSourceSchema = z.enum(["microphone", "tab", "system"]);
export const markerSchema = z
  .object({
    id: z.string().uuid(),
    atSeconds: z.number().finite().min(0).max(3600),
    kind: z.enum(["note", "decision", "task"]),
    text: z.string().trim().max(240),
  })
  .strict();
export const createMeetingTaskSchema = z
  .object({
    origin: z
      .string()
      .max(50)
      .regex(/^(?:marker:[a-f0-9-]{36}|action:[a-f0-9-]{36}:(?:0|[1-9]\d?))$/i),
    title: z.string().trim().min(1).max(240),
    dueDate: z.string().date().nullable(),
  })
  .strict();
export const completionSchema = z
  .object({
    id: z.string().uuid(),
    completed: z.boolean(),
  })
  .strict();
export const meetingTaskSchema = createMeetingTaskSchema.extend(
  completionSchema.shape,
);
export const taskPageSchema = z.object({
  tasks: z.array(
    meetingTaskSchema.extend({
      sessionId: z.string().uuid(),
      sessionName: z.string(),
    }),
  ),
  cursor: z.string().nullable(),
});
export const meetingDraftPageSchema = z.object({
  tenantId: z.number().int().nonnegative(),
  drafts: z.array(
    z.object({
      id: z.string().uuid(),
      name: z.string(),
      createdAt: z.string().datetime(),
      through: z.number().finite().min(0).max(3600),
    }),
  ),
  cursor: z.string().nullable(),
});
export const MAX_MARKERS = 120;
export const MAX_TASKS = 170;
type Marker = z.infer<typeof markerSchema>;
type Task = z.infer<typeof meetingTaskSchema>;
type Meeting = {
  webSource?: z.infer<typeof webSourceSchema>;
  state: "ready" | "uploading";
  markers?: Marker[];
  tasks?: Task[];
  job: { runId: string | null; summary: { actions: unknown[] } | null };
};
const conflict = (message: string) =>
  new CompanionError("SESSION_CONFLICT", message, 409);

export function appendMarker(meeting: Meeting, input: Marker) {
  const marker = markerSchema.safeParse(input);
  if (!meeting.webSource || !marker.success)
    throw new CompanionError("INVALID_REQUEST", "Invalid meeting marker.");
  const markers = (meeting.markers ??= []);
  const existing = markers.find((item) => item.id === marker.data.id);
  if (existing) {
    if (
      existing.kind !== marker.data.kind ||
      existing.atSeconds !== marker.data.atSeconds ||
      existing.text !== marker.data.text
    )
      throw conflict("Marker already exists with different details.");
    return;
  }
  if (meeting.state !== "uploading" || markers.length >= MAX_MARKERS)
    throw conflict("Cannot add another marker to this meeting.");
  markers.push(marker.data);
  markers.sort((a, b) => a.atSeconds - b.atSeconds);
}

export function addMeetingTask(
  meeting: Meeting,
  input: z.input<typeof createMeetingTaskSchema>,
) {
  const task = createMeetingTaskSchema.safeParse(input);
  if (!task.success || !meeting.webSource || meeting.state !== "ready")
    throw new CompanionError(
      "INVALID_REQUEST",
      "Expected a saved web meeting task.",
    );
  const tasks = (meeting.tasks ??= []);
  const { origin, title, dueDate } = task.data;
  const existing = tasks.find((item) => item.origin === origin);
  if (existing) {
    if (existing.title !== title || existing.dueDate !== dueDate)
      throw conflict("A task already exists for this item.");
    return;
  }
  // Bind actions to this processing run. A refreshed summary may use the same
  // index for a completely different action.
  const valid =
    meeting.markers?.some(
      (marker) => marker.kind === "task" && origin === "marker:" + marker.id,
    ) ||
    (meeting.job.runId &&
      meeting.job.summary?.actions.some(
        (_, i) => origin === "action:" + meeting.job.runId + ":" + i,
      ));
  if (!valid || tasks.length >= MAX_TASKS)
    throw conflict("Refresh the meeting before creating a task.");
  tasks.push({ id: crypto.randomUUID(), ...task.data, completed: false });
}

export function setCompletion(
  meeting: Meeting,
  input: z.input<typeof completionSchema>,
) {
  const parsed = completionSchema.safeParse(input);
  if (!parsed.success || !meeting.webSource || meeting.state !== "ready")
    throw new CompanionError("INVALID_REQUEST", "Invalid meeting task update.");
  const task = meeting.tasks?.find((item) => item.id === parsed.data.id);
  if (!task) throw new CompanionError("TASK_NOT_FOUND", "Task not found.", 404);
  task.completed = parsed.data.completed;
}
