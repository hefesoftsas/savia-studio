import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  deployRender,
  renderConfiguration,
  renderTarget,
} from "./docker-provider-render.mjs";

const sha = "a".repeat(40);
const fakeKey = randomUUID();
const digest = `sha256:${"b".repeat(64)}`;
const env = {
  GITHUB_REPOSITORY: "ExampleOwner/ExampleRepo",
  GITHUB_REPOSITORY_ID: "123456",
  GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REF: "refs/heads/main",
  GITHUB_SHA: sha,
  SELF_SERVICE_DOCKER_ENABLED: "true",
  SELF_SERVICE_MODE: "deploy",
  DOCKER_TARGET: "render",
  DOCKER_PLATFORM: "amd64",
  SELF_HOST_RENDER_DEPLOY_HOOK:
    "https://api.render.com/deploy/srv-abc123?key=" + fakeKey,
  SELF_HOST_RENDER_ORIGIN: "https://example-app.onrender.com",
  DOCKER_IMAGE_DIGEST: digest,
};

test("constructs an immutable image URL for the existing Render service", () => {
  const config = renderConfiguration({
    ...env,
    DOCKER_IMAGE_DIGEST: undefined,
  });
  assert.equal(config.hook.searchParams.has("imgURL"), false);
  const { hook, origin, sha: revision } = renderTarget(env);
  assert.equal(hook.origin, "https://api.render.com");
  assert.equal(hook.pathname, "/deploy/srv-abc123");
  assert.equal(hook.searchParams.get("key"), fakeKey);
  assert.equal(
    hook.searchParams.get("imgURL"),
    `ghcr.io/exampleowner/examplerepo-savia-123456@${digest}`,
  );
  assert.equal(origin, "https://example-app.onrender.com");
  assert.equal(revision, sha);
});

test("rejects upstream, non-manual releases and malformed configuration", () => {
  for (const changes of [
    { GITHUB_REPOSITORY: "HefeSoftSAS/savia" },
    { GITHUB_REPOSITORY_ID: "1470838962" },
    { GITHUB_REPOSITORY_ID: "0" },
    { GITHUB_EVENT_NAME: "push" },
    { GITHUB_REF: "refs/heads/feature" },
    { GITHUB_SHA: "abc" },
    { SELF_SERVICE_DOCKER_ENABLED: "false" },
    { SELF_SERVICE_MODE: "plan" },
    { DOCKER_TARGET: "compose" },
    { DOCKER_PLATFORM: "arm64" },
    { DOCKER_IMAGE_DIGEST: `sha256:${"B".repeat(64)}` },
    { DOCKER_IMAGE_DIGEST: "latest" },
    { GITHUB_REPOSITORY: "example/../repo" },
  ]) {
    assert.throws(() => renderTarget({ ...env, ...changes }));
  }
});

test("rejects untrusted hook URLs and service origins without exposing them", () => {
  for (const hook of [
    undefined,
    "https://api.render.com.evil.test/deploy/srv-abc123?key=secret123",
    "https://user:secret@api.render.com/deploy/srv-abc123?key=secret123",
    "https://api.render.com:443/deploy/srv-abc123?key=secret123",
    "http://api.render.com/deploy/srv-abc123?key=secret123",
    "https://api.render.com/deploy/srv-abc123?key=secret123&imgURL=evil",
    "https://api.render.com/deploy/srv-abc123?key=",
    "https://api.render.com/deploy/srv-abc123?key=secret123#fragment",
  ]) {
    assert.throws(
      () => renderTarget({ ...env, SELF_HOST_RENDER_DEPLOY_HOOK: hook }),
      { message: "A valid Render deploy hook is required." },
    );
  }
  for (const origin of [
    undefined,
    "http://example-app.onrender.com",
    "https://example-app.onrender.com.evil.test",
    "https://example-app.onrender.com@127.0.0.1",
    "https://example-app.onrender.com:443",
    "https://example-app.onrender.com/health",
    "https://example-app.onrender.com?token=secret123",
    "https://localhost",
    "https://custom.example.org",
  ]) {
    assert.throws(
      () => renderTarget({ ...env, SELF_HOST_RENDER_ORIGIN: origin }),
      { message: "A valid HTTPS onrender.com service origin is required." },
    );
  }
});

test("triggers once, rejects redirects and waits for healthy matching revision", async () => {
  let time = 0;
  let polls = 0;
  const calls = [];
  await deployRender({
    env,
    now: () => time,
    sleep: async (ms) => {
      time += ms;
    },
    rolloutTimeoutMs: 20,
    pollIntervalMs: 5,
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), ...options });
      if (options.method === "POST") return new Response(null, { status: 200 });
      if (String(url).endsWith("/health")) {
        polls++;
        return Response.json({
          status: "ok",
          database: polls === 1 ? "error" : "ok",
        });
      }
      return new Response(polls < 3 ? "c".repeat(40) : `${sha}\n`);
    },
  });
  assert.equal(polls, 3);
  assert.equal(
    calls[2].url,
    env.SELF_HOST_RENDER_ORIGIN + "/savia-docker-revision.txt?revision=" + sha,
  );
  assert.equal(calls.filter((call) => call.method === "POST").length, 1);
  assert.ok(calls.every((call) => call.redirect === "error"));
  assert.ok(
    calls
      .slice(1)
      .every((call) => call.url.startsWith(env.SELF_HOST_RENDER_ORIGIN + "/")),
  );
});

test("a queued, failed or ambiguous trigger never retries or exposes response details", async () => {
  for (const status of [202, 302, 401, 500, null]) {
    let count = 0;
    await assert.rejects(
      deployRender({
        env,
        fetchImpl: async () => {
          count++;
          if (status === null)
            throw new Error(env.SELF_HOST_RENDER_DEPLOY_HOOK);
          return new Response("secret response", { status });
        },
      }),
      {
        message:
          status === 202
            ? "Render queued the deployment behind another deploy. Check its status before retrying."
            : "The Render deployment request failed or its outcome is unknown. Check its status before retrying.",
      },
    );
    assert.equal(count, 1);
  }
});

test("times out on stale revisions and unhealthy databases without retriggering", async () => {
  for (const stale of [true, false]) {
    let time = 0;
    let posts = 0;
    await assert.rejects(
      deployRender({
        env,
        now: () => time,
        sleep: async (ms) => {
          time += ms;
        },
        rolloutTimeoutMs: 10,
        pollIntervalMs: 5,
        fetchImpl: async (url, options) => {
          if (options.method === "POST") {
            posts++;
            return new Response(null, { status: 200 });
          }
          return String(url).endsWith("/health")
            ? Response.json({ status: "ok", database: stale ? "ok" : "error" })
            : new Response(stale ? "c".repeat(40) : sha);
        },
      }),
      /could not be verified/,
    );
    assert.equal(posts, 1);
    assert.equal(time, 10);
  }
});

test("rejects revisions with extra content even when the SHA is present", async () => {
  let time = 0;
  await assert.rejects(
    deployRender({
      env,
      now: () => time,
      sleep: async (ms) => {
        time += ms;
      },
      rolloutTimeoutMs: 5,
      pollIntervalMs: 5,
      fetchImpl: async (url, options) => {
        if (options.method === "POST")
          return new Response(null, { status: 200 });
        return String(url).endsWith("/health")
          ? Response.json({ status: "ok", database: "ok" })
          : new Response(` ${sha}\n`);
      },
    }),
    /could not be verified/,
  );
});
