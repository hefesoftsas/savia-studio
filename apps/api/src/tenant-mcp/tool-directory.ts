import type { Tool } from "./catalog";
import {
  mcpToolAliasName,
  validMcpToolAlias,
} from "@savia/studio-shared/mcp-tool-alias";
import { solutionToolDescription } from "./solution-copy";
import { pluginRecordCopy } from "./plugin-record-copy";
import { toolCallName } from "./tool-title";

// Build this index only from the caller's authorized subset on this request.
// A cached call may use its old name, never an operation ID, translated title,
// unselected action or another account's catalog.
export function indexTenantTools(
  available: readonly Tool[],
  aliases: Readonly<Record<string, string>> = {},
) {
  const byName = new Map<string, Tool | null>();
  const entries = available.map((tool) => {
    // Look up labels by the full versioned grant. A plugin upgrade or a
    // change of scope must never transfer an old label to a new operation.
    const label = Object.hasOwn(aliases, tool.id)
      ? aliases[tool.id]
      : undefined;
    const alias =
      typeof label === "string" && validMcpToolAlias(label)
        ? label.trim().normalize("NFC")
        : undefined;
    const canonical = toolCallName(tool);
    const name = alias ? mcpToolAliasName(alias) : canonical;
    for (const key of new Set([name, canonical, tool.name])) {
      // Ambiguity must not depend on catalog iteration order.
      byName.set(key, byName.has(key) ? null : tool);
    }
    return { name, alias, tool };
  });
  return {
    list: entries.filter(({ name, tool }) => byName.get(name) === tool),
    resolve: (name: string) => byName.get(name) ?? undefined,
  };
}

// Some clients show only the protocol name and description. Keep the same
// field names, limits and privacy constraints the caller needs to use them.
const descriptions = new Map<string, string>([
  [
    "listar_mis_reuniones_grabadas",
    "Muestra mis reuniones grabadas en este espacio, sin audio ni transcripciones. Si hay más resultados, usa el cursor para ver la página siguiente.",
  ],
  [
    "consultar_reunion_grabada",
    "Consulta los datos de una de mis reuniones, su transcripción y las notas que ya estén guardadas. No descarga audio ni inicia el procesamiento.",
  ],
  [
    "renombrar_reunion_grabada",
    "Cambia únicamente el nombre de una de mis reuniones grabadas.",
  ],
  [
    "listar_mis_grabaciones",
    "Muestra los datos de mis archivos de audio importados y grabaciones anteriores de este espacio. Usa el cursor para ver la página siguiente.",
  ],
  [
    "consultar_notas_de_grabacion",
    "Consulta la transcripción y las notas guardadas de una grabación privada. No descarga audio ni inicia el procesamiento.",
  ],
  [
    "ver_mis_citas",
    "Muestra mis citas confirmadas en este espacio. Indica from y to en formato ISO con zona horaria, con un máximo de 62 días. Devuelve hasta 100 citas e indica si quedan más.",
  ],
  [
    "ver_mi_dia",
    "Consulta cómo tengo organizado Mi día y su revisión en este espacio. Si no se puede editar, la revisión aparece como nula. Se omiten los elementos de otros espacios.",
  ],
  [
    "guardar_mi_dia",
    "Reemplaza la configuración de Mi día con la revisión obtenida al consultar los widgets. Conserva los elementos que no pedí quitar. Usa solo colecciones de este espacio. Ante un conflicto, vuelve a consultar la revisión.",
  ],
  [
    "consultar_formularios_publicos",
    "Muestra los formularios públicos de una colección de este espacio de trabajo.",
  ],
  [
    "publicar_formulario",
    "Publica un formulario de una colección de este espacio para que otras personas puedan responderlo. Confirma la publicación con el usuario.",
  ],
]);

export function toolDescription(tool: Tool) {
  // User labels must never select another tool's instructions.
  return (
    pluginRecordCopy(tool)?.description ??
    solutionToolDescription(tool) ??
    descriptions.get(toolCallName(tool)) ??
    tool.description
  );
}
