import { z } from "zod";

/** Shared identifier schema for solution and extension manifests. */
export const solutionIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/)
  .max(100);
