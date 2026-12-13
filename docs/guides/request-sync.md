# Savia Request synchronization

Savia Request can create Studio workflow drafts that run published request
flows when records are created, updated, or created/updated. The generated
workflow pins each request flow to its current published version.

## Outbound record sync

Choose **Al actualizar un registro** or **Al crear o actualizar un registro**
and select the Studio collection. Enable response write-back and map response
paths such as `steps.request_1.result.code` to writable collection fields. The
workflow writes the mapped values to the event record after the request steps.
Native update nodes use the record ID and `_version` from the trigger, so a
concurrent edit is rejected instead of silently overwritten.

For update triggers, the builder excludes mapped output fields from
`changedFields`. The workflow will not retrigger itself when it writes those
fields. At least one other visible collection field must remain as a trigger
field when write-back is enabled.

## Incoming webhooks

Choose **Webhook entrante**. Leave **Ejecutar flujos de Savia Request**
enabled to run requests with event data. For an inbound-only record update,
clear it and enable **Actualizar un registro existente con el evento entrante**.
Select the target collection, then map webhook payload
paths (for example `trigger.new_status`) to writable fields. The sender must
include the target record's `id` and current numeric `_version`. Studio checks that
version before writing. A stale version fails with a conflict and must be
resolved by the sender before retrying.

The builder creates a draft only. In Studio, publish and enable the workflow,
then open its **Recibir eventos externos** settings and create the URL and
secret. Send JSON with `Authorization: Bearer <secret>` and a stable
`Idempotency-Key` for each event. Keep the secret in the sender's secret store.
Rotate it from the same settings when needed. Reuse an idempotency key when
retrying a delivery so the native endpoint can deduplicate it. Reusing a
key with different JSON is rejected. A corrected event needs a new key.

For example, map `trigger.new_status` to the record's status field. An event
for a test record can contain the following data.

```json
{ "id": "sample-record", "_version": 3, "new_status": "approved" }
```

The webhook acknowledges receipt before the scheduler applies the update.
Check **Panel de integraciones** for conflicts. When using inbound and
outbound workflows together, keep inbound-only fields out of the outbound
trigger. Test with a disposable record before enabling live actions.

Incoming webhook triggers can also run request flows without writing to a
Studio record. The example request mapping uses `trigger.<field>` paths from
the JSON body.

### Create or update records by an external key

For webhook imports, enable **Crear o sincronizar registros por clave externa
única**, choose a unique text field in the target collection, and map the
external key and other event fields. Choose what should happen when the key
already exists: keep the existing record, or update it. Updates read the
matched record's current `_version` and submit a version-checked write, so a
concurrent edit is reported as a conflict. New event fields do not overwrite
an existing record unless the update policy is selected. The create node uses
the collection's unique index to arbitrate simultaneous deliveries.

The generated workflow may run request flows first and then synchronize the
record. This node creates a record when no key matches. Existing create nodes
that use `matchField` without a policy keep their prior behavior and skip
updates.

## Map a response array into records

In **Mapear resultado a registros**, choose **Crear varios desde una lista**,
select an array of objects in the response, map its fields, and inspect the
preview. Confirming creates up to 100 records. Optional native relations can
map fields from each same array item to related collections; the parent and
related rows are submitted together in a native record bundle. Bundle writes
use idempotency keys, so retrying after an uncertain response replays the
committed row instead of creating a duplicate. No records are written until
the explicit confirmation.

## Paginate a scheduled source

In a scheduled source workflow, choose **Páginas de registros con cursor** in
the synchronization mode selector. Select the input field that the published
Savia Request flow uses for its page cursor, then enter the dotted paths to the
array of rows and the next cursor in the response. Map each target collection
field to a path inside one row, such as `id` or `customer.externalId`. The
selected match field must be a unique text field and must have a row mapping.

The workflow requests pages until the response cursor is empty or unchanged.
It stores the source cursor and row offset by workspace, workflow, and sync
step. Each row write and its offset commit together, so a retry resumes at the
first uncommitted row. Unique-key matching makes page replays safe if a failure
occurs before the next cursor commits. A scheduled run continues from the last
saved cursor on the next interval. Each response page is limited to 1,000 rows
and each run processes at most 100 pages. A source with more pages reaches
the run limit after checkpointing progress. Use stable ordering and a cursor
that remains valid across retries. An empty next cursor retains the current
page cursor, so the next run may revisit the last page.

Overlapping executions of one synchronization step wait for its lease.
During a retry, the service can reuse a stored page for that execution.
Successful completion removes its temporary page data. Job outputs contain
counts and the cursor. Keep sensitive values out of cursors. If a live
delivery was claimed but no response was confirmed, review it before
resubmitting to avoid repeating an external side effect.

Choose **Una respuesta, un registro** to retain the existing single-record
mapping behavior. Changing the source flow version or cursor paths starts a
fresh cursor for that synchronization step.
