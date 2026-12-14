import {
  requestCrudRows,
  requestPageSchema,
} from "@savia/studio-shared/request-page";
import type { StudioObject } from "@savia/studio-shared/metadata";
import type { AccessPolicy } from "@savia/studio-shared/access-control";
import {
  decideRecord,
  projectRecord,
} from "@savia/studio-shared/access-evaluator";

export type ReadRequestCollection = (
  pageName: string,
  actionId: string,
) => Promise<unknown>;

export async function requestCollectionRows(
  object: Pick<StudioObject, "name" | "config">,
  read: ReadRequestCollection,
  policy?: AccessPolicy,
): Promise<Record<string, unknown>[]> {
  const page = requestPageSchema.parse(object.config.studio?.requestPage);
  if (!page.crud)
    throw new Error(
      "La página no tiene una lista de Savia Request configurada.",
    );
  const rows = requestCrudRows(await read(object.name, page.crud.list), {
    ...page.crud,
    rowsPointer: "",
  });
  return rows.map((row) => {
    const record: Record<string, unknown> = {};
    for (const field of Object.keys(object.config.fields)) {
      const responseKey = page.crud!.responseFields?.[field] ?? field;
      if (Object.hasOwn(row, responseKey)) record[field] = row[responseKey];
    }
    const id = String(row[page.crud!.rowIdKey]);
    record.id = id;
    if (policy) {
      const accessRecord = {
        id,
        createdBy: null,
        values: Object.fromEntries(
          Object.entries(record).filter(([key]) => key !== "id"),
        ),
      };
      const projected = projectRecord(
        accessRecord,
        decideRecord(policy, `collection:${object.name}`, "read", accessRecord),
      );
      return { ...projected.values, id };
    }
    return record;
  });
}
