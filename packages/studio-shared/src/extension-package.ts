import { z } from "zod";
import { identifier, supportedTypes } from "./metadata";
import { solutionIdSchema } from "./solution-id";
import {
  solutionPackageSchema,
  type SolutionPackage,
} from "./solution-package";
import type { ExtensionRegistry } from "./extension-registry";

export {
  ExtensionRegistry,
  createExtensionRegistry,
  extensionManifestSchema,
} from "./extension-registry";
export type { ExtensionManifest, TrustedExtension } from "./extension-registry";

export type ExtensionObjectRequirement = {
  id: string;
  object: SolutionPackage["objects"][number];
  requiredFields: Readonly<
    Record<
      string,
      {
        types: readonly string[];
        required?: boolean;
        optionValues?: readonly string[];
      }
    >
  >;
};

const extensionObjectRequirementSchema = z
  .object({
    id: solutionIdSchema,
    object: z.unknown(),
    requiredFields: z.record(
      identifier,
      z
        .object({
          types: z.array(z.enum(supportedTypes)).min(1),
          required: z.boolean().optional(),
          optionValues: z.array(z.string().trim().min(1).max(200)).optional(),
        })
        .strict(),
    ),
  })
  .strict();

export function createExtensionObjectRequirements(
  registry: ExtensionRegistry,
  requirements: readonly ExtensionObjectRequirement[],
): ReadonlyMap<string, ExtensionObjectRequirement> {
  const entries = new Map<string, ExtensionObjectRequirement>();
  for (const requirement of requirements) {
    const parsed = extensionObjectRequirementSchema.parse(requirement);
    const extension = registry.get(parsed.id);
    if (!extension)
      throw new Error(
        `La extensión ${parsed.id} no está incluida en el release.`,
      );
    if (extension.builtIn)
      throw new Error(
        `La extensión integrada ${parsed.id} no puede declarar una colección instalable.`,
      );
    if (entries.has(parsed.id))
      throw new Error(
        `El requisito de colección para ${parsed.id} está duplicado.`,
      );
    const object = solutionPackageSchema.parse({
      format: "savia.solution",
      formatVersion: 1,
      id: "extension.requirements",
      version: "1.0.0",
      label: "Extension requirements",
      description: "Trusted extension collection requirement.",
      requires: [],
      objects: [parsed.object],
    }).objects[0];
    entries.set(parsed.id, {
      id: parsed.id,
      object,
      requiredFields: parsed.requiredFields,
    });
  }
  return entries;
}
