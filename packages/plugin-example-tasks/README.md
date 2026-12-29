# Example Tasks

The workbench shows a table on larger screens. On phones, tasks appear as
individual entries with a labeled management action. Search stays visible,
while the collection summary and secondary actions can be expanded as needed.
The example provides Spanish, English, and Portuguese captions.

Run from the repository root:

```sh
bun install
bun run dev
# In a second terminal:
bun run plugin:dev packages/plugin-example-tasks --tenant 0
bun run --cwd packages/plugin-example-tasks test
bun run --cwd packages/plugin-example-tasks typecheck
```

The development command targets local tenants only, installs immutable build versions,
and refreshes the plugin inside Savia after successful builds, preserving the current route. Unsaved plugin forms reset when the plugin remounts.
Production packaging: `bun store:pack packages/plugin-example-tasks`.
See [Plugin development](../../docs/guides/plugin-development.md).

## Expose the example through MCP

Package and install version 1.1.0 in a commercial test tenant. Open the
tenant's **MCP servers** tab and create two servers.

- Choose **Public (no sign-in)** and **Visitor checklist**. Pass a priority of
  `normal` or `urgent`. The reply is a template rendered in memory.
- Choose **Savia sign-in (OAuth)** and **Team tasks**. Create a task in
  Studio, then use its record ID to read its name. The caller needs access
  to that record and field.

Each connection uses its own full URL. Neither preset grants access until
a tenant administrator selects it on an enabled server. See the
[connection guide](../../docs/remote-mcp.md#tenant-servers).
