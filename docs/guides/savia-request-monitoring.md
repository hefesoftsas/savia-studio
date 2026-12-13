# Savia Request background monitoring

Savia Request runs a scheduled check once per hour, independently of open admin
pages. The worker stores one current monitoring snapshot per tenant. It includes
the previous 24 hours of run counts and latency, credentials expiring within
seven days, and changes to published flow input contracts. Contract alerts name
connector actions that consume the affected flow and remain visible until an
administrator marks them reviewed.

The check reads Savia's database and may fetch OpenAPI documents from
server-configured loopback endpoints. It never requests arbitrary tenant
URLs, follows redirects, inspects stored credentials, or runs configured
requests. Configure provider watches on the server by setting
`PROVIDER_OPENAPI_SPECS` to a JSON array.

```json
[
  {
    "id": "local-provider",
    "tenantId": "tenant:101",
    "url": "http://127.0.0.1:19090/openapi.json",
    "flowIds": ["orders"]
  }
]
```

Each watch is restricted to `localhost`, `127.0.0.1`, or `[::1]` over HTTP.
This permits local provider simulators and blocks public or tenant-supplied
targets. Watches are scoped to one tenant and list the flow IDs whose connectors
consume that provider. For self-hosted deployments, pass the JSON string through
`SAVIA_REQUEST_PROVIDER_OPENAPI_SPECS`. Cloudflare Workers use the
`PROVIDER_OPENAPI_SPECS` worker binding. Savia also compares published flow
input schemas, so it reports both provider contract changes and changes to the
OpenAPI contract Savia exposes for consumers. Saved snapshots contain schema
structure only. OpenAPI examples, defaults, and descriptions are discarded.

Cloudflare runs the scheduled handler from the hourly cron in
`apps/savia-request/wrangler.jsonc`. The self-hosted application includes the
same handler from its scheduler. The monitor limits each tenant to one completed
check per hour. Local verification runs
the scheduled handler against an isolated Wrangler D1 database without opening
the admin UI.

```sh
pnpm --filter @savia/request exec vitest run src/server/monitoring.test.ts
```

The admin integration dashboard reads the saved snapshot and records review
acknowledgements. Opening or closing the dashboard does not start or stop
monitoring.
