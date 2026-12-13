# Shared connections for Savia Request

Savia Request connections let tenant administrators keep provider credentials
in one encrypted record and reuse them across requests. Open **Secretos →
Conexiones compartidas** to create, update, or remove a connection. Each
connection has a tenant-local identifier, a display name, an exact list of
allowed HTTPS hosts, secret HTTP header values such as `x-api-key`, an optional
expiration time, and an environment (`base`, `development`, `test`, or
`production`). Existing
connections belong to `base`. An id may be reused in another environment, with
separate hosts and credentials. Updates that omit the expiration keep the previous date. Explicitly clearing it removes the deadline.

Connection secrets use the existing Savia Request `ENCRYPTION_KEY` and
AES-GCM storage helper. List and save responses contain header names and
configuration metadata only. Secret values are never returned after save.
Leaving an existing secret field empty preserves its stored value. Mark a
header for removal to delete it. Connection records are isolated by tenant and
are deleted during tenant purge.

To rotate a credential, enter its replacement value under the same header and
save. The previous value is replaced in the encrypted record. It is never read
back by the UI. Set an expiration time when the provider supplies one. Expired
connections remain visible for administration, but diagnostics and live runs
reject them before sending a request. Replace the credential or clear its
expiration after confirming the provider issued a valid replacement.

Choose a shared connection on a request step to send its headers on live runs.
The destination must use HTTPS and match one of the connection's allowed
hosts exactly, including its port when configured. Wildcards, IP addresses,
localhost names, and non-HTTPS destinations are rejected. The request's own
headers cannot override a connection header. A step with a shared connection
cannot also use its built-in Basic or OAuth authentication fields. OAuth
authorization-code and client-credentials settings remain available as
per-request mechanisms when no shared connection is selected.

Mock runs do not load or send shared credentials. A selected connection that
has been deleted, is unreadable, or does not authorize the target host causes a
live run to fail before the external request. Redirects are not followed, so
credentials cannot be forwarded to another host. Connection values are added
after request hooks execute, and remain subject to the existing response
redaction and request trace safeguards.

The connection management API is tenant-scoped and administrator-only. List
and delete operations accept `?environment=...`; save bodies accept an
`environment` field. Omitting it selects `base`.

- `GET /api/connections` lists safe metadata.
- `PUT /api/connections/{id}` creates or updates metadata and secret headers.
- `DELETE /api/connections/{id}` removes the selected connection.
- `POST /api/connections/{id}/check` accepts an environment and HTTPS URL,
  then checks local decryption and the exact host allowlist. It never makes a
  network request and returns only the host, configured header names, and
  expiration metadata. A connection saved for another environment is unavailable to the current run.

Each request step stores only the selected connection identifier. Exporting or
importing flow variables does not export or import shared connections.

## Validation

The automated end-to-end check uses a simulated provider by stubbing the local
fetch boundary. It verifies that the rotated authorization header reaches the
mock, successful and unauthorized provider responses produce the expected run
status, errors and run traces do not contain the credential, and expired
credentials are blocked before fetch. The **Validar localmente** control checks
only local decryption, expiration, and host authorization. A successful result
does not prove that a provider accepts the credential.

For a future real-provider validation, use a dedicated sandbox account and a
temporary least-privilege credential, restrict the connection to the sandbox's
exact HTTPS host, and send a read-only health/profile request with no customer
data. Record only the timestamp, target host, HTTP status, and request/run ID.
Do not save response bodies or authorization headers in validation notes. Revoke
the temporary credential at the provider and remove or rotate the saved secret
when validation ends. Production credentials must not be used for this protocol.
