import { z } from "zod";

export type DashboardLayout = { version: 1; boards: DashboardBoard[] };
export type DashboardBoard = {
  id: string;
  title: string;
  favorite: boolean;
  widgets: DashboardWidget[];
};
export type DashboardWidget = {
  id: string;
  title: string;
  source: string;
  dimension: string;
  measure: string;
  aggregate: "count" | "sum" | "avg" | "min" | "max";
  kind:
    | "kpi"
    | "bars"
    | "line"
    | "donut"
    | "table"
    | "funnel"
    | "scatter"
    | "stacked";
  width: 1 | 2 | 3;
  height: 1 | 2;
  color: "green" | "blue" | "amber" | "violet";
  format: "number" | "currency" | "percent";
  filterField: string;
  secondary: string;
};

const uuid = z.string().uuid();
const shortText = z.string().trim().min(1).max(80);
const fieldText = z.string().max(128);
const source = z
  .string()
  .regex(/^(collection:[a-z][a-z0-9_]{0,47}|metabase:[1-9][0-9]{0,9})$/);

export const dashboardWidgetSchema = z
  .object({
    id: uuid,
    title: shortText,
    source,
    dimension: fieldText,
    measure: fieldText,
    aggregate: z.enum(["count", "sum", "avg", "min", "max"]),
    kind: z.enum([
      "kpi",
      "bars",
      "line",
      "donut",
      "table",
      "funnel",
      "scatter",
      "stacked",
    ]),
    width: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    height: z.union([z.literal(1), z.literal(2)]),
    color: z.enum(["green", "blue", "amber", "violet"]),
    format: z.enum(["number", "currency", "percent"]),
    filterField: fieldText,
    secondary: fieldText,
  })
  .strict();

export const dashboardBoardSchema = z
  .object({
    id: uuid,
    title: shortText,
    favorite: z.boolean(),
    widgets: z.array(dashboardWidgetSchema).max(24),
  })
  .strict();

export const dashboardLayoutSchema = z
  .object({
    version: z.literal(1),
    boards: z.array(dashboardBoardSchema).max(12),
  })
  .strict()
  .superRefine((layout, context) => {
    const boardIds = new Set<string>();
    const widgetIds = new Set<string>();
    layout.boards.forEach((board, boardIndex) => {
      if (boardIds.has(board.id))
        context.addIssue({
          code: "custom",
          path: ["boards", boardIndex, "id"],
          message: "Board IDs must be unique.",
        });
      boardIds.add(board.id);
      board.widgets.forEach((widget, widgetIndex) => {
        if (widgetIds.has(widget.id))
          context.addIssue({
            code: "custom",
            path: ["boards", boardIndex, "widgets", widgetIndex, "id"],
            message: "Widget IDs must be unique.",
          });
        widgetIds.add(widget.id);
      });
    });
  });
