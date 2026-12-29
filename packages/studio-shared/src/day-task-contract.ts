import { z } from "zod";
import { identifier } from "./metadata";
import { isTimeZone } from "./civil-date";

/** Optional My Day contribution for a declared records screen. */
export const storeDayTaskSchema = z
  .object({
    titleField: identifier,
    dueField: identifier,
    completedField: identifier,
    timeZone: z.string().refine(isTimeZone, "Invalid time zone").optional(),
    completion: z.literal("toggle").optional(),
    parent: z
      .object({ collection: identifier, field: identifier })
      .strict()
      .optional(),
  })
  .strict();
export type StoreDayTask = z.infer<typeof storeDayTaskSchema>;
