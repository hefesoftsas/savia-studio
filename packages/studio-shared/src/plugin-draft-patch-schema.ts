import { z } from "zod";

// File offsets count UTF-16 code units in the unmodified source. The project
// file schema enforces the tighter path, file count and UTF-8 byte limits.
const offset = z.number().int().nonnegative();
const splice = z.tuple([offset, offset, z.string()]);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const draftPatchSchema = z.strictObject({
  format: z.literal("savia.draft-diff.v1"),
  base: digest,
  target: digest,
  modules: z.boolean(),
  edits: z
    .array(
      z.strictObject({
        file: z.string().min(1),
        changes: z.array(splice).min(1).max(128).nullable(),
      }),
    )
    // A full rename can delete every retained module and add as many again.
    .max(2 * 256 + 5),
});
export type DraftPatch = z.infer<typeof draftPatchSchema>;
export type DraftSplice = z.infer<typeof splice>;
