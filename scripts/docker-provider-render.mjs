import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { dockerTarget } from "./docker-provider.mjs";

// Render's hook is a secret. Never include its URL or response in errors.
export function renderConfiguration(env) {
  const target = dockerTarget(env);
  if (target.target !== "render")
    throw new Error("Select an independent Render deployment.");

  // Accept only the exact hook shape. Reject extra parameters, credentials,
  // alternate ports and paths before appending Render's imgURL parameter.
  const hook = env.SELF_HOST_RENDER_DEPLOY_HOOK;
  if (
    !/^https:\/\/api\.render\.com\/deploy\/srv-[a-z0-9]+\?key=[A-Za-z0-9_-]{8,256}$/.test(
      hook ?? "",
    )
  ) {
    throw new Error("A valid Render deploy hook is required.");
  }

  // Limit probes to Render-managed HTTPS hostnames. Custom DNS names can
  // resolve to private addresses, so they are deliberately unsupported.
  const origin = env.SELF_HOST_RENDER_ORIGIN;
  if (
    !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.onrender\.com\/?$/.test(
      origin ?? "",
    )
  ) {
    throw new Error("A valid HTTPS onrender.com service origin is required.");
  }

  return { ...target, hook: new URL(hook), origin: new URL(origin).origin };
}

export function renderTarget(env) {
  const { hook, origin, packageName, sha } = renderConfiguration(env);
  if (!/^sha256:[a-f\d]{64}$/.test(env.DOCKER_IMAGE_DIGEST ?? ""))
    throw new Error("An immutable image digest is required.");
  hook.searchParams.set("imgURL", packageName + "@" + env.DOCKER_IMAGE_DIGEST);
  return { hook, origin, sha };
}

export async function deployRender({
  env = process.env,
  fetchImpl = globalThis.fetch,
  sleep = delay,
  now = Date.now,
  rolloutTimeoutMs = 300_000,
  pollIntervalMs = 5_000,
} = {}) {
  const target = renderTarget(env);
  try {
    const response = await fetchImpl(target.hook, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    // Render returns 202 when another deploy is in progress. Do not send
    // another request or claim success for an unconfirmed queued deployment.
    if (response.status === 202) {
      throw new Error("queued");
    }
    if (response.status !== 200) throw new Error("failed");
  } catch (error) {
    if (error?.message === "queued") {
      throw new Error(
        "Render queued the deployment behind another deploy. Check its status before retrying.",
      );
    }
    throw new Error(
      "The Render deployment request failed or its outcome is unknown. Check its status before retrying.",
    );
  }

  const deadline = now() + rolloutTimeoutMs;
  while (now() < deadline) {
    const timeout = Math.max(1, Math.min(10_000, deadline - now()));
    try {
      const options = {
        method: "GET",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(timeout),
      };
      const [health, revision] = await Promise.all([
        fetchImpl(`${target.origin}/health`, options),
        fetchImpl(
          `${target.origin}/savia-docker-revision.txt?revision=${target.sha}`,
          options,
        ),
      ]);
      if (health.ok && revision.ok) {
        const [state, sha] = await Promise.all([
          health.json(),
          revision.text(),
        ]);
        if (
          state?.status === "ok" &&
          state?.database === "ok" &&
          (sha === target.sha || sha === `${target.sha}\n`)
        ) {
          return;
        }
      }
    } catch {
      // Transient failures and invalid responses are retried until the deadline.
    }
    const remaining = deadline - now();
    if (remaining > 0) await sleep(Math.min(pollIntervalMs, remaining));
  }
  throw new Error(
    "Render rollout could not be verified before the deadline. Check the service before retrying.",
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv[2] === "check") {
      renderConfiguration(process.env);
      console.log("Render settings validated.");
    } else if (process.argv[2] === "deploy") {
      await deployRender();
      console.log("Render deployment verified.");
    } else throw new Error("Select check or deploy.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
