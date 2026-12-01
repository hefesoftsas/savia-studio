import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const authProject = new URL("../apps/auth/", import.meta.url);

export function localAuthOptions(env = process.env) {
  const usesMailpit = !env.SAVIA_SMTP_HOST;
  const vars = {
    SAVIA_ADMIN_REDIRECT_URI:
      env.SAVIA_ADMIN_REDIRECT_URI || "http://127.0.0.1:5173/auth/callback",
    SAVIA_SMTP_HOST: env.SAVIA_SMTP_HOST || "127.0.0.1",
    SAVIA_SMTP_PORT: env.SAVIA_SMTP_PORT || (usesMailpit ? "1025" : "465"),
    SAVIA_SMTP_FROM: env.SAVIA_SMTP_FROM || "no-reply@savia.test",
    SAVIA_SMTP_SECURITY:
      env.SAVIA_SMTP_SECURITY || (usesMailpit ? "plain" : "tls"),
    SAVIA_SMTP_ALLOW_INSECURE:
      env.SAVIA_SMTP_ALLOW_INSECURE || (usesMailpit ? "true" : "false"),
  };
  const bindings = Object.fromEntries(
    Object.entries(vars).map(([key, value]) => [
      key,
      { type: "plain_text", value },
    ]),
  );
  for (const name of [
    "BETTER_AUTH_SECRET",
    "SAVIA_INTERNAL_BRIDGE_KEY",
    "SAVIA_SMTP_USERNAME",
    "SAVIA_SMTP_PASSWORD",
  ]) {
    if (env[name]) bindings[name] = { type: "secret_text", value: env[name] };
  }
  return {
    config: fileURLToPath(new URL("wrangler.jsonc", authProject)),
    bindings,
    dev: {
      remote: false,
      server: { hostname: "127.0.0.1", port: 8788 },
      inspector: { port: 9230 },
      registry:
        env.WRANGLER_REGISTRY_PATH ||
        fileURLToPath(
          new URL("../.wrangler/savia-local-dev-registry", import.meta.url),
        ),
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const require = createRequire(new URL("package.json", authProject));
  const { unstable_startWorker } = require("wrangler");
  let worker;
  const stop = async () => {
    const running = worker;
    worker = undefined;
    try {
      await running?.dispose();
    } catch {
      console.error("Could not stop the local Auth runtime.");
      process.exitCode = 1;
    }
  };
  try {
    worker = await unstable_startWorker(localAuthOptions());
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    await worker.ready;
  } catch {
    await stop();
    console.error("Could not start the local Auth runtime.");
    process.exitCode = 1;
  }
}
