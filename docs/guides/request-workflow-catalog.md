# Savia Request actions in native Workflows

Native Workflows can invoke a published Savia Request flow as a workflow step.
The step editor loads the tenant-scoped Savia Request catalog and pins the
selected published version in the workflow definition. Each named request
input maps to a workflow value, including trigger values and outputs from
earlier steps.

Catalog visibility and live-action grants come from Savia Request. The admin
Studio requests the catalog through its authenticated connector transport. The
native Flows app requests it through the host bridge at
`/tenant:<selected-tenant>/savia/native/request-catalog`; the host binds the
tenant from the active session before forwarding the request. The browser does
not choose a tenant independently.

New catalog selections run in mock mode by default. Live mode appears only for
connector grants returned for that exact flow and pinned version. Changing the
flow or version clears the live grant; a grant missing from a refreshed catalog
is cleared as well. Review and configure live connector permissions in
Requests. The workflow editor does not create or widen those grants.

Manual flow ID, version ID, and input mappings remain available when a flow is
not present in the catalog or the catalog cannot be loaded. Existing manually
configured steps keep their mappings. Selecting a catalog action preserves
mappings for input names shared with the previous selection and creates empty
mappings for newly required inputs.
