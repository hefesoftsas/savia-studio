import { z } from "zod";
import { solutionIdSchema } from "./solution-id";
import {
  validateExtensionRuntime,
  type ExtensionRuntimeContribution,
} from "./extension-runtime";

const semanticVersionSchema = z
  .string()
  .regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)
  .max(30);

export const extensionManifestSchema = z
  .object({
    format: z.literal("savia.extension"),
    formatVersion: z.literal(1),
    id: solutionIdSchema,
    version: semanticVersionSchema,
    label: z.string().trim().min(1).max(100),
    description: z.string().max(1000),
    labels: z
      .object({
        es: z.string().trim().min(1).max(100).optional(),
        en: z.string().trim().min(1).max(100).optional(),
        pt: z.string().trim().min(1).max(100).optional(),
      })
      .strict()
      .optional(),
    descriptions: z
      .object({
        es: z.string().max(1000).optional(),
        en: z.string().max(1000).optional(),
        pt: z.string().max(1000).optional(),
      })
      .strict()
      .optional(),
    requires: z.array(solutionIdSchema).max(30).default([]),
    apiVersion: z.literal(1),
  })
  .strict();

export type ExtensionManifest = z.infer<typeof extensionManifestSchema>;

export type TrustedExtension = {
  manifest: ExtensionManifest;
  builtIn?: boolean;
  runtime?: ExtensionRuntimeContribution;
};

/**
 * Lightweight registry and manifest parsing for consumers that do not need
 * declarative solution object schemas.
 */
export class ExtensionRegistry {
  #extensions: ReadonlyMap<string, TrustedExtension>;

  constructor(extensions: readonly TrustedExtension[]) {
    const entries = new Map<string, TrustedExtension>();
    for (const extension of extensions) {
      const parsed = extensionManifestSchema.parse(extension.manifest);
      if (entries.has(parsed.id))
        throw new Error(
          `El identificador de extensión ${parsed.id} está duplicado.`,
        );
      entries.set(parsed.id, {
        builtIn: extension.builtIn === true,
        manifest: parsed,
        runtime: validateExtensionRuntime(parsed.id, extension.runtime),
      });
    }
    for (const extension of entries.values())
      for (const dependency of extension.manifest.requires)
        if (!entries.has(dependency))
          throw new Error(
            `La dependencia ${dependency} de ${extension.manifest.id} no está incluida en el release.`,
          );
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const visit = (id: string) => {
      if (visited.has(id)) return;
      if (visiting.has(id))
        throw new Error(`La extensión ${id} tiene una dependencia circular.`);
      visiting.add(id);
      for (const dependency of entries.get(id)!.manifest.requires)
        visit(dependency);
      visiting.delete(id);
      visited.add(id);
    };
    for (const id of entries.keys()) visit(id);
    this.#extensions = entries;
  }

  get(id: string): TrustedExtension | undefined {
    return this.#extensions.get(id);
  }

  ids(): string[] {
    return [...this.#extensions.keys()].sort((left, right) =>
      left.localeCompare(right),
    );
  }

  isBuiltIn(id: string): boolean {
    return this.#extensions.get(id)?.builtIn === true;
  }
}

export function createExtensionRegistry(
  extensions: readonly TrustedExtension[],
): ExtensionRegistry {
  return new ExtensionRegistry(extensions);
}
