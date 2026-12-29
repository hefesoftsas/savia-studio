import { describe, expect, it } from "bun:test";
import type { RuntimeEnvironment } from "../src/runtime";
import { createRuntimeRouter } from "../src/runtime-router";

const url = "https://routes.example/health";
function bindings(): RuntimeEnvironment {
  return { DB: {}, DOCUMENTS: {} } as RuntimeEnvironment;
}

describe("Worker route table lifetime", () => {
  it("shares only registrations and keeps one effective origin per environment", async () => {
    const environment = bindings();
    const resolve = createRuntimeRouter(async (_env, _overrides, urls) => ({
      urls,
    }));
    const first = await resolve(url, environment, {});
    expect(first.urls.personalApiKeyDeploymentId).toBeNull();
    expect(
      await resolve(
        "https://routes.example/v1/identity/me?tenant=2",
        environment,
        {},
      ),
    ).toBe(first);
    expect(await resolve(url, { ...environment }, {})).not.toBe(first);

    const second = await resolve("https://other.example/docs", environment, {});
    expect(second).not.toBe(first);
    expect(second.urls.authorizationUrl).toBe(
      "https://other.example/api/auth/oauth2/authorize",
    );
    expect(await resolve(url, environment, {})).not.toBe(first);

    environment.SAVIA_PUBLIC_ORIGIN = "https://routes.example";
    const explicit = await resolve(url, environment, {});
    expect(explicit.urls.personalApiKeyDeploymentId).toBe(
      "https://routes.example",
    );
    expect(
      await resolve("https://tenant.routes.example/v1/pages", environment, {}),
    ).toBe(explicit);
    environment.SAVIA_PUBLIC_ORIGIN = "https://changed.example";
    expect((await resolve(url, environment, {})).urls.tokenUrl).toBe(
      "https://changed.example/api/auth/oauth2/token",
    );
    delete environment.SAVIA_PUBLIC_ORIGIN;
    const local = await resolve(
      "http://localhost:8787/health",
      environment,
      {},
    );
    expect(local.urls.personalApiKeyDeploymentId).toBe("http://localhost:8787");
    expect(
      await resolve("http://localhost:8788/health", environment, {}),
    ).not.toBe(local);
  });

  it("invalidates a warm table when bindings are added, changed, removed or exchanged", async () => {
    const environment = bindings();
    const resolve = createRuntimeRouter(async () => ({}));
    let current = await resolve(url, environment, {});
    const checkReplacement = async () => {
      const next = await resolve(url, environment, {});
      expect(next).not.toBe(current);
      expect(await resolve(url, environment, {})).toBe(next);
      current = next;
    };
    environment.STUDIO_INTEGRATION_KEY = "initial-fixture";
    await checkReplacement();
    environment.STUDIO_INTEGRATION_KEY = "changed-fixture";
    await checkReplacement();
    delete environment.STUDIO_INTEGRATION_KEY;
    environment.COMPANION_ENABLED = "true";
    await checkReplacement();
    delete environment.COMPANION_ENABLED;
    await checkReplacement();
    environment.DB = bindings().DB;
    await checkReplacement();
    environment.DOCUMENTS = bindings().DOCUMENTS;
    await checkReplacement();
  });

  it("never reuses or retains request-specific overrides", async () => {
    const environment = bindings();
    const resolve = createRuntimeRouter(async (_env, options) => ({ options }));
    const original = await resolve(url, environment, {});
    const options = { publicForms: { disableCaptcha: true } };
    const custom = await resolve(url, environment, options);
    expect(custom.options).toBe(options);
    expect(await resolve(url, environment, options)).not.toBe(custom);
    expect(await resolve(url, environment, {})).toBe(original);
  });

  it("keeps a consistent snapshot while bindings rotate mid-registration", async () => {
    const environment = bindings();
    const original = environment.DB;
    const ready = Promise.withResolvers<void>();
    const resolve = createRuntimeRouter(async (snapshot) => {
      await ready.promise;
      return { db: snapshot.DB };
    });
    const slow = resolve(url, environment, {});
    environment.DB = bindings().DB;
    const current = resolve(url, environment, {});
    ready.resolve();
    expect((await slow).db).toBe(original);
    expect((await current).db).toBe(environment.DB);
    expect(await resolve(url, environment, {})).toBe(await current);
  });

  it("bypasses reuse for inherited bindings and non-enumerable overrides", async () => {
    const environment = Object.create(bindings()) as RuntimeEnvironment;
    const resolve = createRuntimeRouter(async (env, options) => ({
      env,
      options,
    }));
    const one = await resolve(url, environment, {});
    expect(one.env.DB).toBe(environment.DB);
    expect(await resolve(url, environment, {})).not.toBe(one);
    const plain = bindings();
    const options = Object.defineProperty({}, "publicForms", {
      value: { disableCaptcha: true },
    });
    const custom = await resolve(url, plain, options);
    expect(custom.options).toBe(options);
    expect(await resolve(url, plain, options)).not.toBe(custom);
    Object.defineProperty(plain, "COMPANION_ENABLED", { value: "true" });
    const hidden = await resolve(url, plain, {});
    expect(hidden.env.COMPANION_ENABLED).toBe("true");
    expect(await resolve(url, plain, {})).not.toBe(hidden);
  });

  it("does not share pending builds or cache stale results and retries failed builds", async () => {
    const environment = bindings();
    const first = Promise.withResolvers<object>();
    let calls = 0;
    const resolve = createRuntimeRouter(async () => {
      calls += 1;
      if (calls === 1) throw new Error("failed registration");
      if (calls === 2) return first.promise;
      return {};
    });
    await expect(resolve(url, environment, {})).rejects.toThrow(
      "failed registration",
    );
    const slow = resolve(url, environment, {});
    environment.AUTH = { fetch: async () => Response.json({ user: null }) };
    const current = await resolve(url, environment, {});
    first.resolve({});
    expect(await slow).not.toBe(current);
    expect(await resolve(url, environment, {})).toBe(current);
    expect(calls).toBe(3);
  });
});
