import { z } from "@hono/zod-openapi";
import type { SaviaAgentScreen } from "@savia/release-catalog/agent-tools";
import { renameSessionSchema, sessionSchema } from "../companion/sessions";
import {
  recordingListSchema,
  recordingNotesSchema,
} from "../companion/recordings";
import type { Tool } from "./catalog";
import { object, type Schema } from "./tool-input";

const id = {
  type: "string",
  format: "uuid",
  pattern:
    "^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$",
};
const path = object({ id }, ["id"]);
const detailInput = object({ path }, ["path"]);
const pageInput = (maxLength: number) =>
  object({ query: object({ cursor: { type: "string", maxLength } }) });
const { $schema, ...renameBody } = z.toJSONSchema(renameSessionSchema, {
  target: "draft-7",
  io: "input",
});

function transcript(value: z.infer<typeof recordingNotesSchema>["transcript"]) {
  if (!value) return null;
  const { text, source, durationSeconds } = value;
  return { text, source, durationSeconds };
}

const renamedSessionSchema = sessionSchema.omit({
  job: true,
  markers: true,
  tasks: true,
});

function renamedSessionMetadata(value: unknown) {
  const { id, name, createdAt, updatedAt, sources, state, durationSeconds } =
    renamedSessionSchema.parse(value);
  return { id, name, createdAt, updatedAt, sources, state, durationSeconds };
}

function sessionMetadata(value: unknown) {
  const session = sessionSchema.parse(value);
  const { id, name, createdAt, updatedAt, sources, state, durationSeconds } =
    session;
  const { status, completedChunks, totalChunks } = session.job;
  return {
    id,
    name,
    createdAt,
    updatedAt,
    sources,
    state,
    durationSeconds,
    job: { status, completedChunks, totalChunks },
  };
}

function sessionDetail(value: unknown) {
  const session = sessionSchema.parse(value);
  return {
    ...sessionMetadata(session),
    transcripts: Object.entries(session.job.transcripts).map(
      ([key, entry]) => ({
        segment: key,
        ...transcript(entry)!,
      }),
    ),
    summary: session.job.summary,
  };
}

export function companionTools(
  enabled: boolean,
  screen?: SaviaAgentScreen,
): Tool[] {
  if (!enabled || (screen && screen !== "companion-recordings")) return [];
  const tools: Tool[] = [];
  function add(
    name: string,
    description: string,
    path: string,
    method: "GET" | "PATCH",
    inputSchema: Schema,
    project: (data: unknown) => unknown,
  ) {
    tools.push({
      id: `${method} ${path}`,
      name: `savia_${name}`,
      description,
      group: "Companion recordings",
      path,
      method,
      write: method !== "GET",
      inputSchema,
      project,
    });
  }
  const sessions = "/v1/companion/sessions";
  add(
    "list_companion_sessions",
    "List your private recording sessions in this workspace. Use the returned cursor for the next page. Audio is never included.",
    sessions,
    "GET",
    pageInput(2048),
    (value) => {
      const page = z
        .object({
          sessions: z.array(sessionSchema),
          cursor: z.string().nullable(),
        })
        .parse(value);
      return {
        sessions: page.sessions.map(sessionMetadata),
        cursor: page.cursor,
      };
    },
  );
  add(
    "read_companion_session",
    "Read your saved session metadata, existing transcripts and notes. This does not start processing or retrieve audio.",
    `${sessions}/{id}`,
    "GET",
    detailInput,
    sessionDetail,
  );
  add(
    "rename_companion_session",
    "Rename your owned recording session. This changes its saved name only.",
    `${sessions}/{id}`,
    "PATCH",
    object({ path, body: renameBody }, ["path", "body"]),
    renamedSessionMetadata,
  );
  const recordings = "/v1/companion/recordings";
  add(
    "list_companion_recordings",
    "List your private imported or legacy recording metadata in this workspace. Use the returned cursor for the next page.",
    recordings,
    "GET",
    object({ query: object({ cursor: id }) }),
    (value) => {
      const page = recordingListSchema.parse(value);
      return {
        recordings: page.recordings.map(
          ({
            id,
            source,
            format,
            durationSeconds,
            createdAt,
            name,
            origin,
          }) => ({
            id,
            source,
            format,
            durationSeconds,
            createdAt,
            name,
            origin,
          }),
        ),
        cursor: page.cursor,
      };
    },
  );
  add(
    "read_companion_recording_notes",
    "Read saved transcript and notes for your private recording. This does not start processing or retrieve audio.",
    `${recordings}/{id}/notes`,
    "GET",
    detailInput,
    (value) => {
      const notes = recordingNotesSchema.parse(value);
      return {
        transcript: transcript(notes.transcript),
        summary: notes.summary,
        language: notes.language,
      };
    },
  );
  return tools;
}
