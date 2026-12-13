# Design a workflow from Savia Request

Open **Integraciones → Workflows → Diseñar en Savia Flows** to start with the current
request or describe a workflow to the configured assistant. Review the
proposed steps and branches. Saving creates a manual draft in the selected
tenant. Follow **Abrir el borrador en Savia Flows** to edit the native graph,
review mappings, test and publish. Existing drafts remain in Workflows.
The workflow wizard also links to its newly created draft. Expand
**Versiones y entradas del borrador** to inspect the pinned versions and
trigger fields. The proposal and draft link stay available when you switch
tabs within the same request. Switching requests or reloading clears this
local view. Reopen a saved draft in Savia Flows.

**Guardar lienzo** stores a private, encrypted copy of the validated graph
and card positions for this request, user and tenant. It includes condition
literals, so keep secrets out of the graph. Use **Abrir lienzo** after a reload.
Opening checks the current request catalog and validates the graph again.
It asks before replacing graph edits or unsaved card-position changes.
**Pantalla completa** gives the canvas more
space. Escape returns to the previous view and focuses its toggle.

### Review and test a proposal

1. In **Diseñar con IA**, describe the integration and choose **Proponer gráfico**.
   Inspect each request and the targets for both outcomes of a condition.
   The proposal stays separate from the canvas until you choose **Aplicar al lienzo**.
2. Choose **Simular integración** to validate the native graph and preview
   each pinned request, including requests on alternative branches. Each
   preview runs with synthetic inputs and the test environment in mock mode.
   The server returns only success, step count and a failure status code.
   To trace a route, enter a synthetic JSON trigger. The preview evaluates
   conditions using the native evaluator, the trigger, previous condition
   results and successful request statuses. It stops at a failed request or
   unavailable field. It does not pass response payloads between previews.
   No execution history, Studio draft or live call is created by preview.
3. If a request fails, **Proponer corrección** includes the failed node IDs
   and normalized outcomes in a refinement. Examine the new proposal, then
   discard or apply it. Recheck any changed nodes. Saving a tested graph
   rechecks version IDs and blocks a changed version until you test again.
4. Choose **Guardar borrador en Studio** separately to create a manual draft.
   Test the actual trigger values, branch decisions and downstream effects
   in Savia Flows before any activation.

### Arrange and connect nodes

You can edit each step's name and selected request, and edit condition fields,
operators and comparison values in the selected step's properties. Use **Añadir solicitud**
or **Añadir condición** to add steps, and **Eliminar paso** to remove a step.
Drag a step by its **Mover** handle to change its order. In **Mapa de rutas**, drag
a card to arrange its position on the canvas. Use **Acercar mapa**, **Alejar mapa**
and **Restablecer zoom** to adjust the view. Click the minimap to navigate or focus it and press
Enter or Space to center the view. Focus a card and use Shift+arrow keys
to reposition it. Changing card positions does not change routes. Save the canvas to retain them.
To connect a route, drag the destination by its grip onto the source's
**Siguiente**, **Sí** or **No** output. For example, drop step 4 on step 2's
**No** output to follow step 4 when the condition is false. Drop the grip on
another step name to reorder. Select a card to open its properties in the
inspector. In the node list, use the up and down arrow keys to move selection.
You can also use **Subir paso** and **Bajar paso**
to reorder, or set **Siguiente** and **Si no** from their labeled selectors to
connect routes or finish a route. These controls provide keyboard-accessible
alternatives to dragging. The editor validates the graph before enabling draft
creation. Fix the displayed validation error before saving. Reordering also
changes which node appears first in the native workflow definition.
Select a node in **Mapa de rutas** to focus its properties in the editor. Follow the
numbered destinations to check both outcomes of a condition. After saving,
continue editing in Savia Flows.

Use **Deshacer cambio** to reverse recent graph changes, including edits to
node properties, route connections, added or removed steps and ordering. Use
**Rehacer** to restore an undone change. The editor keeps up to 50 changes in
each direction; making a new change clears the redo history. The labeled route
selectors are the direct way to connect or finish routes on touch screens and
with a keyboard.

You can ask the configured assistant to refine the current graph with another
instruction. The request includes the current structural graph and condition
field references and operators so the assistant can preserve unaffected steps.
Comparison values and step labels are omitted from this structural context.
The editor resolves a returned `__KEEP__` comparison locally only when the
condition ID, field and operator still match. An unresolved placeholder
blocks acceptance of the proposal. Use **Deshacer cambio** repeatedly
to restore earlier proposals. Manual edits are local until you save the draft. Instructions,
request names and condition values should not contain secrets or private request
data.

The assistant receives the instruction and flow names and identifiers.
Keep sensitive values out of instructions and names. Proposals must contain
one to twenty nodes, use known requests and supported conditions, and pass
the native workflow graph validation. Saving resolves each request using
the authorized action catalog. A request without an accessible published
version blocks draft creation. Each input initially points to a trigger
field based on node ID and input position, such as `trigger.request_1_1`.
Check these references in the [native action picker](request-workflow-catalog.md).
Creating the draft neither publishes a workflow nor sends a provider request.

## Prepare a request from documentation

In **Asistente IA**, enter the goal and open **Importar con IA** and select **OpenAPI**. Paste JSON or YAML with a fixed HTTPS server and up to 100
operations. The document is parsed locally. The model receives the goal,
operation identifiers, methods, input names, authentication categories and
success status codes. It selects an operation and proposes a success check.
The client builds the URL and placeholders from the local specification.
The response cannot supply the URL, credentials, body or scripts.

Review path and query parameters, top-level JSON fields, authentication and
the expected HTTP status. Templates use string placeholders. Complete any
headers, nested objects, non-string types and authentication settings manually.
Applying a proposal adds a draft step and missing inputs with empty values.
Existing input values are preserved. Choose a [shared connection](request-connections.md)
or configure the appropriate authentication before a live run.
