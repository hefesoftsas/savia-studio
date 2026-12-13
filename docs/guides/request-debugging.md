# Debug and diagnose Savia Request flows

The request debugger runs only in mock mode. It uses the local mock runner and
does not call a provider or create a history record. Each advance replays the
saved flow from its first step through the selected step. It does not resume a
prior execution. Earlier scripts and mocks can therefore produce a different
result on replay.

## Breakpoints and full scenarios

Open **Ejecutar → Depurar paso a paso** for a saved flow. Set a point of
interruption beside a step, then simulate to that point. You can also simulate
the full scenario in one pass. A failed step stops the scenario. Resetting or
changing the input clears the debug trace. The endpoint rejects live mode and
does not persist any trace or output.

The debugger shows step status, HTTP status, duration, and public variable
names used or produced. The protected inspection panel lists explicit public
output mappings available at each step. Values are hidden by default.
Select **Mostrar estados y conteos públicos de respuestas simuladas** before
running to inspect a small set of literal JSON mock fields. The output name
must match the top-level path. Permitted fields are booleans `ok` and
`success`, integers `count` from 0 through 100 and `state` or `status` with
one of `ok`, `pending`, `ready`, `failed`, `success`, `completed`, `cancelled`.
The server checks the redacted response and excludes known secrets. Changes
to the input, request or environment clear consent. The debugger never
returns input values, full response bodies, raw errors, credentials or
authentication headers. Secret and sensitive variable names are filtered from the variable
summary.

## Diagnose a failed run

For a failed saved run, use **Sugerir corrección con IA** to request contextual
advice. The request contains only the run mode, step positions, failure and
timing indicators, applicable HTTP status codes, and coarse structure such as
the method, body format and JSON validity, authentication kind, placeholder
count, mapping count, and check kinds. It does not include flow definitions,
mapping paths, parameter names or values, JSON bodies, variable names or
values, provider responses, credentials, or authentication settings.

The browser builds a fixed set of safe repairs from the saved step. Options include matching a
mock status to its configured 2xx check, updating a check to an observed live
2xx response, trimming and deduplicating output mappings, normalizing spaces in
`{{variable}}` placeholders, removing JSON trailing commas when that alone
repairs the body, or removing a manual Authorization header when explicit
authentication is configured. The model receives only the available repair
IDs and can select one ID or `none`. It never receives the patch contents. The
selected patch is shown for review and requires **Aplicar al borrador** before
the local draft changes. Arbitrary model generated patches and changes to
credentials or secret values are not supported.

After applying a reviewed status repair, simulate the flow again and confirm
the provider contract before saving or publishing the draft.
