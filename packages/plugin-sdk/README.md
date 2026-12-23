# @savia/plugin-sdk

Small helpers for plugins that run against Savia's existing `PluginApi`. The
contract types are re-exported from `@savia/studio-shared`; this package does
not implement a second host API.

```ts
import { definePlugin, type PluginApi } from "@savia/plugin-sdk";

const plugin = definePlugin({
  render(element: HTMLElement, savia: PluginApi) {
    element.textContent = savia.i18n?.locale ?? "es";
    return () => {
      element.textContent = "";
    };
  },
  renderPanel(element, savia) {
    // Reusable editor mount.
    return () => {
      element.replaceChildren();
    };
  },
});

export const { render, renderPanel } = plugin;
```

Each renderer manages mounts by element: reusing an element cleans up its prior
mount, and each returned cleanup is idempotent. `renderPanel` cleanup is
separate from the normal `render` cleanup.

The optional `@savia/plugin-sdk/react` entry exports `defineReactPlugin`,
`useCollection`, and `useRecord`. React and React DOM are peer dependencies of
that entry. Hooks expose `{ data, loading, error, refresh }`; they do not cache
responses or infer whether any mutation was persisted locally or on the server.

The `@savia/plugin-sdk/testing` entry exports `createMockPluginApi`. It supports
in-memory collection listing, record reads and writes, schema descriptions,
version conflicts, denied operations, and offline failures. Unsupported API
areas such as settings, actions, connections, and services reject with an
explicit error instead of returning pretend data.

```tsx
import { defineReactPlugin, useCollection } from "@savia/plugin-sdk/react";
import type { PluginApi } from "@savia/plugin-sdk";

function TasksScreen({ savia }: { savia: PluginApi }) {
  const tasks = useCollection<{ id: string; title: string }>(savia, "tasks", {
    perPage: 50,
  });
  if (tasks.loading) return <p>Loading…</p>;
  if (tasks.error) return <p>Could not load tasks.</p>;
  return (
    <ul>
      {tasks.data?.data.map((task) => (
        <li key={task.id}>{task.title}</li>
      ))}
    </ul>
  );
}

const plugin = defineReactPlugin(TasksScreen);
export const { render, renderPanel } = plugin;
```

### Quick tours in Savia

Add steps to visible elements inside your plugin root. The Savia header opens
the tour for the current screen. This works with HTML or JSX and requires no
extra permissions.

```html
<input
  type="search"
  aria-label="Search tasks"
  data-savia-tour-title="Find a task"
  data-savia-tour="Search by name. Clear the field to see all tasks."
  data-savia-tour-order="1"
/>
<button
  type="button"
  data-savia-tour-title="Add a task"
  data-savia-tour="Choose a name and owner before saving."
  data-savia-tour-order="2"
>
  New task
</button>
```

Use localized plain text. Titles and descriptions are capped at 90 and 500
characters. The first 24 visible steps in ascending numeric order are shown.
Order defaults to zero and ties follow DOM order. Hidden controls are skipped.
Reopen the guide after switching views. If no steps are marked, Savia looks
for headings, tabs, search boxes, selectors and summaries. No control is
activated. The host renders the help and clips highlights to the plugin frame.
Previously cached offline packages need a refresh to use the new runtime.

## Voice notes in Studio screens

Call `recordVoiceNote(signal)` from a button click. Savia handles microphone
permission, pause, resume, the two-minute limit and cleanup in the host window.
Other plugins must wait for the user to confirm in the host dialog before
recording begins. The plugin receives a File only after the user selects Listo.
Cancellation returns null. Handle unsupported browsers, denied permission and
older hosts as errors. Offer a separate file picker as a fallback.

```tsx
import { recordVoiceNote } from "@savia/plugin-sdk";
import { ChatVoiceButton } from "@savia/plugin-ui/chat";

<ChatVoiceButton
  record={recordVoiceNote}
  onVoice={file => setDraftAudio(file)}
  onError={error => setError(error.message)}
/>
```

The button cancels an in-progress recording when unmounted. Files may be
WebM, Ogg or MP4 audio depending on the browser. Recording does not upload,
transcribe, save or send anything. Request consent before sharing a note
with an inference provider. Use HTTPS or a loopback development origin.

## Documentos y vista previa en plugins

Importa la función desde el submódulo para que los plugins que no generan documentos eviten cargar las bibliotecas de Word y PDF.

```ts
import { createDocument, openDocumentPreview } from "@savia/plugin-sdk/documents"

const informe = () => createDocument({
  name: "Informe de compras",
  format: "docx",
  brand: "Compras",
  section: "Seguimiento",
  footer: "Borrador para revisión",
  body: "## Entregas\n\n- Revisar cantidades\n- Confirmar fecha",
})

async function ver() {
  const abierto = await openDocumentPreview(informe)
  if (!abierto) return "Usa Descargar para abrir el informe."
}
```

Llama a ver directamente desde el clic. También puedes pasar un File o una función que lea un archivo autorizado. El visor de Savia requiere HTTPS o localhost, admite DOCX y PDF de hasta 4 MiB y usa WebAssembly en una pestaña de solo lectura. El resultado indica si se abrió la pestaña y se entregó el archivo al canal. El visor informa de los errores de lectura. Captura errores de generación o carga y conserva una acción de descarga.

createDocument devuelve un File (docx, pdf o txt). Admite títulos, párrafos y listas en los formatos enriquecidos. Usa useFirstHeading para tomar el título del contenido. El plugin decide cómo guardar el archivo y conserva sus permisos habituales. La vista previa no concede acceso al almacenamiento ni envía contenido al proveedor de IA.
