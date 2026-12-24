import { createDatabaseConnector } from "@aws-amplifygen3/db-js";
import { createHmac } from "node:crypto";
import { fileURLToPath } from "node:url";
import mcp from "../../mcp/src/worker";
import { createApplication } from "../../self-hosted/src/application";
import { loadServerConfiguration } from "../../self-hosted/src/config";
import { amplifyDatabaseConfiguration } from "../../self-hosted/src/database-config";
import { startHttpServer } from "../../self-hosted/src/http-server";

let stage = "validating the runtime environment";
async function main() {
  const env = process.env;
  const config = loadServerConfiguration({
    ...env,
    // Never derive a trusted OAuth origin from an incoming Host header.
    SAVIA_PUBLIC_ORIGIN: env.SAVIA_PUBLIC_ORIGIN || env.AMPLIFY_APP_URL,
    SAVIA_DATA_DIR: "/tmp/savia",
    SAVIA_ADMIN_DIR: fileURLToPath(new URL("./shell", import.meta.url)),
  });
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(
    config.canonicalHost,
  );
  if (
    !local &&
    (!env.AMPLIFY_BACKEND_BRANCH_ARN ||
      !config.publicOrigin.startsWith("https://"))
  )
    throw new Error(
      "Amplify requires a trusted HTTPS origin and a backend branch.",
    );
  if (env.AMPLIFY_BACKEND_BRANCH_ARN && local)
    throw new Error("A deployed backend must use a public HTTPS origin.");

  stage = "connecting to the Amplify database";
  const connector = createDatabaseConnector();
  const pool = await connector.pgConfig();
  const database = amplifyDatabaseConfiguration({ ...pool, max: 2 });
  stage = "initializing Savia storage, migrations and authentication";
  // Keep the private MCP transport inside the one supported compute server.
  // The public API gateway still authenticates and exchanges every token.
  const mcpSecret =
    env.SAVIA_MCP_SHARED_SECRET?.trim() ||
    createHmac("sha256", config.authSecret)
      .update("savia:amplify:private-mcp:v1")
      .digest("hex");
  const apiFetch: typeof fetch = async (input, init) =>
    app.fetch(new Request(input, init));
  const app = await createApplication(
    { ...config, platform: "amplify", database },
    { ...env, SAVIA_MCP_URL: undefined, SAVIA_MCP_SHARED_SECRET: mcpSecret },
    {
      MCP: {
        fetch: async (input, init) =>
          mcp.fetch(new Request(input, init), {
            SAVIA_API_URL: config.publicOrigin,
            SAVIA_MCP_SHARED_SECRET: mcpSecret,
            API: { fetch: apiFetch },
          }),
      },
    },
  );
  stage = "starting the HTTP listener";
  const http = await startHttpServer({
    ...config,
    amplifyProxy: Boolean(env.AMPLIFY_BACKEND_BRANCH_ARN),
    fetchApi: app.fetch,
    realtime: app.realtime,
  }).catch(async (error) => {
    await app.close();
    throw error;
  });
  process.once("SIGTERM", () => {
    void http
      .close()
      .then(() => app.close())
      .catch(() => {
        console.error("Savia could not finish closing the database pools.");
      });
  });
}

await main().catch((error: unknown) => {
  // Driver and connector errors can contain credentials or SQL parameters.
  // Keep the useful stage and PostgreSQL error code, never the raw exception.
  const cause = error instanceof Error ? error.cause : undefined;
  const code = (cause ?? error) as { code?: unknown };
  const reason =
    typeof code?.code === "string" && /^[A-Z0-9]{5}$/.test(code.code)
      ? " (SQLSTATE " + code.code + ")"
      : "";
  throw new Error("Savia startup failed while " + stage + reason + ".");
});
