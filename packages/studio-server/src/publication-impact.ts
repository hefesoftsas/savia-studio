import { dialectFor } from "@savia/db/dialect";
import type { WorkflowOptions } from "@savia/flows-native/routes";
import type { PublicationImpact } from "@savia/studio-shared/publication-impact";
import type { previewSchema } from "./schema";

type Preview = Awaited<ReturnType<typeof previewSchema>>;

function changedFieldNames(preview: Preview) {
  if (!preview.changed) return [];
  const pending = new Set([
    ...Object.keys(preview.previous.config.fields),
    ...Object.keys(preview.next.config.fields),
  ]);
  const changed: string[] = [];
  for (const { before, after } of preview.records) {
    for (const field of pending) {
      if (
        !Object.is(before[field], after[field]) &&
        JSON.stringify(before[field]) !== JSON.stringify(after[field])
      ) {
        pending.delete(field);
        changed.push(field);
      }
    }
    if (!pending.size) break;
  }
  return changed.sort();
}

async function updateWorkflows(
  db: D1Database,
  workspace: string,
  preview: Preview,
) {
  const postgres = dialectFor(db).name === "postgres";
  const triggerType = postgres
    ? "v.definition::jsonb #>> '{trigger,type}'"
    : "json_extract(v.definition,'$.trigger.type')";
  const collection = postgres
    ? "v.definition::jsonb #>> '{trigger,collection}'"
    : "json_extract(v.definition,'$.trigger.collection')";
  const watched = postgres
    ? "v.definition::jsonb #>> '{trigger,changedFields}'"
    : "json_extract(v.definition,'$.trigger.changedFields')";
  // Use the enabled, published trigger. Draft steps, conditions and values
  // never need to leave the database for the designer's review.
  const { results } = await db
    .prepare(
      `SELECT w.name, ${watched} AS watched, count(*) OVER () AS total
     FROM workflows w JOIN workflow_versions v
       ON v.workspace_id=w.workspace_id AND v.workflow_id=w.id AND v.id=w.published_version
     WHERE w.workspace_id=? AND w.enabled=1
       AND ${triggerType} IN ('updated','created_or_updated') AND ${collection}=?
     ORDER BY w.name,w.id LIMIT 10`,
    )
    .bind(workspace, preview.next.name)
    .all<{ name: string; watched: string | null; total: number }>();
  return {
    total: Number(results[0]?.total ?? 0),
    items: results.map(({ name, watched }) => {
      const watchedFields: string[] = watched ? JSON.parse(watched) : [];
      return {
        name,
        watchedFields,
        removedFields: watchedFields.filter(
          (field) => !Object.hasOwn(preview.next.config.fields, field),
        ),
      };
    }),
  };
}

export async function publicationImpact(
  db: D1Database,
  preview: Preview,
  workspace: string,
  principalId: string,
  authorize: WorkflowOptions["authorizeWorkflow"],
): Promise<PublicationImpact> {
  const impact: PublicationImpact = {
    valid: preview.valid,
    presentationOnly: preview.presentationOnly,
    changed: preview.changed,
    total: preview.total,
    errors: preview.errors.slice(0, 100),
  };
  if (!preview.valid) return impact;
  impact.syncRecords = preview.records.length;
  impact.changedFields = preview.presentationOnly
    ? []
    : changedFieldNames(preview);
  if (
    !preview.presentationOnly &&
    principalId &&
    (await authorize?.({ workspace, principalId, action: "view" }))
  )
    impact.nativeWorkflows = await updateWorkflows(db, workspace, preview);
  return impact;
}
