# Savia Request result mapping

The result mapper connects values from a completed Savia Request flow to
writable fields in a Studio collection. It supports creating one record,
updating a versioned record, and creating multiple records from an array in the
flow response.

## Map fields

Choose a collection, then connect a result path to each destination field.
Drag a path from **Resultado JSON** onto a field card, or use the accessible
**Origen del valor** selector. Search narrows the available paths. Sensitive
paths and hidden, read-only, formula, reserved, or sensitive destination fields
are excluded. A field can use a compatible transformation such as trimming
text, converting a number, converting a localized number, normalizing an ISO
8601 date, or joining a list. Localized numbers accept decimal commas and
grouped thousands; malformed values are rejected. Date only values stay
`YYYY-MM-DD`; date times are normalized to UTC. Invalid conversions appear in
the preview and block the write until corrected.

The preview shows the exact mapped record. For updates, load the destination
record first. Compare the before and after values for mapped fields. The
JSON preview includes the record ID, version and mapped values only. The update is version checked. The mapper does not
write until **Confirmar** is selected, and Savia's collection write
capabilities determine whether create or update is available.

Before confirming, check the destination collection, number of mapped fields
or records, and the preview values. For multi-record writes, inspect the rows
and any related rows. Invalid mappings and values block confirmation. The
preview itself does not write data.

## Create records from a list

Choose **Crear varios desde una lista**, select an object array, then map the
fields that should be created for each item. The preview shows each parent
record and its mapped related rows. Up to 100 records can be created in one
confirmation. Every selected field must map to a compatible value in the chosen
array; a failure in any row blocks the whole batch before submission.

Native relations are optional. Select a relation and map fields from the same
array item to its related collection. Each parent and related row is submitted
as one native record bundle. Batch writes use per-row idempotency keys, so a
retry after a partial or uncertain result does not duplicate rows already
confirmed by Savia.

## Infer a collection schema

In **Crear varios desde una lista**, choose a JSON array and select
**Inferir esquema** to propose a collection from its rows. The preview lists
the proposed fields and types. Text, number, and boolean values become text,
number, and toggle fields; nested values and sensitive names are excluded.
When every sample row has a distinct, nonempty string or numeric `id`, the
proposal keeps it as a unique `external_id` field so later syncs can match
source records.
Review the collection identifier, visible name, fields, and payload before
selecting **Confirmar y crear esquema**. The action uses Studio's collection
creation endpoint and checks for name conflicts first.

Object arrays nested inside the selected rows can be selected as related
collections. Savia creates each selected collection and then an explicit
one-to-many local relation through Studio. A local relation stores associations
between records; it does not automatically copy nested response rows into the
new collection. Create those records by mapping the corresponding array with
the mapper and confirm each write after reviewing its preview. If creation
fails partway through, the error identifies the failure and any collections
already created remain available in Studio.

## Save a mapping recipe

**Guardar mapeo** stores the collection, result paths, and non-default
transformations privately for the current user and tenant. It does not store
sample values, record IDs, or result data. **Recuperar mapeo** restores paths
that still exist in the current response and collection; review the preview
before confirming a write. If the response, tenant, collection, or mapping
changes while recovery is loading, the pending recovery is discarded so it
cannot replace the newer selection or edits.

## Start from an integration template

The integration library offers examples for searching, creating, and updating
records, plus a two-step search-and-update sequence. Choose a template, enter
an HTTPS destination for each step, then review the generated fields and
expected status before adding it to the draft. Imported Savia templates carry
portable field structure only; they do not include destinations, credentials,
or response data. Configure authentication through a saved connection and use
simulation to verify a draft before publishing it.
