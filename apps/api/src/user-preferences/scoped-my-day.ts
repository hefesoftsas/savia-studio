import { createHash } from "node:crypto";
import {
  defaultMyDayWidgets,
  parseMyDayWidgets,
  type MyDayWidgetsLayout,
} from "@savia/studio-shared/my-day-widgets";

export class MyDayWidgetsConflictError extends Error {}

export function myDayInWorkspace(layout: MyDayWidgetsLayout, tenantId: number) {
  return layout.widgets.every(
    (widget) =>
      !("apiBasePath" in widget) ||
      widget.apiBasePath === `/v1/studio/${tenantId}`,
  );
}

/** The revision represents the normalized layout, including the default. */
export function myDayRevision(layout: MyDayWidgetsLayout) {
  return createHash("sha256")
    .update(JSON.stringify(parseMyDayWidgets(layout)))
    .digest("hex");
}

export async function saveScopedMyDayWidgets(
  db: D1Database,
  principalId: string,
  tenantId: number,
  revision: string,
  input: unknown,
) {
  const layout = parseMyDayWidgets(input);
  if (!myDayInWorkspace(layout, tenantId))
    throw new MyDayWidgetsConflictError(
      "The layout references another workspace",
    );

  const row = await db
    .prepare("SELECT layout FROM user_my_day_widgets WHERE principal_id=?")
    .bind(principalId)
    .first<{ layout: string }>();
  let current: MyDayWidgetsLayout;
  try {
    current = row
      ? parseMyDayWidgets(JSON.parse(row.layout))
      : defaultMyDayWidgets();
  } catch {
    throw new MyDayWidgetsConflictError(
      "The saved layout could not be verified",
    );
  }
  if (
    !myDayInWorkspace(current, tenantId) ||
    myDayRevision(current) !== revision
  )
    throw new MyDayWidgetsConflictError("The saved layout changed");

  const values = [
    JSON.stringify(layout),
    new Date().toISOString(),
    principalId,
  ];
  const result = row
    ? await db
        .prepare(
          "UPDATE user_my_day_widgets SET layout=?, updated_at=? WHERE principal_id=? AND layout=?",
        )
        .bind(...values, row.layout)
        .run()
    : await db
        .prepare(
          "INSERT INTO user_my_day_widgets (layout,updated_at,principal_id) VALUES (?,?,?) ON CONFLICT(principal_id) DO NOTHING",
        )
        .bind(...values)
        .run();
  if (!result.meta.changes)
    throw new MyDayWidgetsConflictError("The saved layout changed");
  return layout;
}
