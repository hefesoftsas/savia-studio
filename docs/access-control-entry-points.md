# Access-control enforcement inventory

Status: scoped native enforcement implemented. Unsupported adapter, generated request-page, configuration and extension paths retain protected legacy authorization and are not delegable by custom CRM roles. See [permissions.md](permissions.md) for supported actions and rollout constraints.

Server-generated native read predicates can use `$recordId` to restrict a
grant to a set of records. The evaluator reads the immutable record ID and
the SQL compiler binds each group of IDs as a JSON array before pagination.
An editable field cannot override this value. The internal operand does not
add a field to the custom grant editor.

Admin checks the Studio route against effective read grants. If every
workspace policy request fails at the network layer, the current session's
query keeps its last route decision. A cold query has no access to reuse.
A denial without another granting workspace closes the route. API record
and action policies remain authoritative for each request.

| Entry point                            | Current owner / guard                                | Required policy boundary                                      |
| -------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------- |
| Tenant Studio and published aliases    | routes/studio.ts; manager or shared-collection check | Active tenant, collection/action, rows and fields             |
| Platform tenant zero                   | routes/studio.ts; platform administrator             | Reserved tenant authorization and collection policy           |
| Native records/counts/search           | studio-server/index.ts, services.ts, query.ts        | Predicate before pagination; projection before serialization  |
| Schema/bootstrap/menu metadata         | studio-server/schema.ts, menu-layout.ts, index.ts    | Configure separately from record reads                        |
| Bulk/import/export/restore             | studio-server/operations.ts, index.ts                | Explicit action plus each record and field                    |
| Relations/options/managed collections  | crm/collection-*.ts                                  | Source field and target record authorization                  |
| Files/downloads                        | studio-server/index.ts                               | Parent collection/record authorization before R2 access       |
| Extensions/connections/settings        | studio-server/extension-*.ts                         | Execute separately from configure; no secret projection       |
| External CRM connections and workspace | external-crm routes; studio-server/integrations.ts   | Current principal policy before side effects                  |
| Local manifest/pull/push/receipts      | studio-server/local-sync.ts                          | Principal, scope, revision, projection and removals           |
| Domain operational API                 | apps/api runtime domain registration                 | Same record and field decisions for command/document paths    |
| Request pages/results                  | apps/api/src/request-pages and request-results       | Current scoped execution permission                           |
| Assistant and MCP                      | assistant/service.ts, apps/mcp/src/index.ts          | Protected service entrypoints; no raw-data bypass             |
| Identity/tenant administration         | routes/identity.ts, tenants.ts                       | Protected global identity; tenant assignment editing separate |
| Public forms                           | public-forms routes/service                          | Explicit public capability; never inherited administrator     |
| Admin resource navigation              | auth/react-admin-auth-provider.ts                    | Effective permission summary; server remains authoritative    |

Legacy customer synchronization has been retired. Generic shared HubSpot collections continue to follow their collection-level read and schema/bootstrap policies.

New parity evidence: access-control-parity.test.ts covers the five initial roles, cross-tenant rejection, reserved platform tenant and operational customer capabilities. Existing dynamic-crm.test.ts covers file/export isolation and persistence; hubspot-workspace.test.ts covers shared/private provider behavior. Remaining entrypoint evidence is added with enforcement.
