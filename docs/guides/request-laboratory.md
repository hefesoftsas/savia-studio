# Savia Requests local API laboratory

## Build a synthetic sequence

In **Asistente IA**, expand **IA simulada · Diseñar una secuencia**. Try
`Crear un pedido y consultar su estado`. The local rule set recognizes orders,
customers, invoices and products. It proposes a lookup or creation, a detail
request and optionally a status check. It runs entirely in the browser
without a model call or provider credentials.

Choose **Objetivo** to type a goal or fill in an example. Choose **OpenAPI**
to use a document instead. Switching keeps both drafts while the panel is
mounted and clears the preview. Only the selected source is used. The existing
importer reads up to eight operations for this tool, preserving document order.
It replaces the provider origin with `https://example.invalid`, keeps path and
input placeholders and picks the first documented 2xx status or 200. When
possible it binds a subsequent `id` to the first step's synthetic ID. This
is an example mapping. Review the path, response shape, method and names.
Use synthetic documents without secrets or personal data.

Review the list and sample responses. **Descartar secuencia** discards it.
**Añadir secuencia al borrador** adds it in mock mode. Complete any input
values, then run a simulation. The proposal does not configure authentication,
activate workflows or publish a request.

## Test failure handling

Open a saved request in simulation mode, with valid input and no unsaved
changes. In the execution view, expand **Laboratorio de API**. Select a step.
The server runs the prefix through that step in the test environment using
the current operation input. Editing the input or replacing the flow cancels
pending tests and clears prior results. Use synthetic values only. The
laboratory uses the existing mock debugger and never sends a live request.
A test can use the stored response, a synthetic HTTP response or a timeout.
The optional delay is an integer from 0 to 3,000 ms. A custom JSON string
can contain up to 16,384 characters. HTTP 204 ignores the body.

**Ejecutar 8 pruebas** runs the stored control response, HTTP 401, 403, 404,
429, 500, a simulated timeout and the original control again. Each failure
must reach the selected step and cause the expected failure. A failure in
a prerequisite is reported separately. The last control checks recovery.
The series uses only the selected delay. Cancel to stop the remaining cases.
Results stay in the current view. The API returns execution metadata without
request or response bodies. It rejects live scenarios, inspection of values
and other environments. This exercises request checks and error handling.
It does not emulate network transport, OAuth exchanges or a production SLA.

For a failed, recorded mock run, choose **Diagnosticar con IA simulada**.
The local assistant selects a predefined repair such as matching a mock
status to its check, removing a trailing JSON comma, or normalizing a
placeholder. Review its scope before **Aplicar al borrador**. A changed
step invalidates an earlier proposal. If no safe patch applies, the
assistant gives guidance. The separate connected assistant is optional.

## Navigate and compare

Focus an open request tab and press Left, Right, Home or End to move focus.
Enter or Space opens that tab at its remembered step. In the history JSON
comparison, select two runs in either order; the older run is shown as
**Antes** and the newer as **Después**. Search by path and filter by addition,
removal or modification. An empty search shows when no paths match.
Contract warnings still describe the full comparison. In the graph map,
**Ordenar rutas** places branches at the same depth side by side and joins
below their inputs. **Deshacer orden** restores the previous positions.
Save the canvas to keep the layout in the private workspace.

See [record mapping](request-mapping.md), [reconciliation](request-reconciliation.md)
and [debugging](request-debugging.md).

## Contextual controls

Focus a help button with Tab, hover over it or tap it to open the hint.
Escape or a tap outside dismisses it. The laboratory distinguishes the
selected scenario from the fixed series. Track the active test, cancel
the series or use **Limpiar resultados** to clear the displayed report
without running another test. **Limpiar filtros** restores all change types
and paths in the JSON comparison.
