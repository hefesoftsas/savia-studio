// Invoked only by smoke.sh in a fresh, network-isolated container pair.
// Never accept a user-supplied target, login or saved MFA credential.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readdir } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createGunzip } from "node:zlib";
import { Worker } from "node:worker_threads";
import { setTimeout as wait } from "node:timers/promises";

const origin = "http://127.0.0.1:8085";
const backend = "http://127.0.0.1:8443";
const secret = () => randomBytes(36).toString("base64url");
const email = "amplify-smoke@example.test";
const password = secret() + "-Aa1!";
const env = {
  PATH: process.env.PATH,
  AMPLIFY_BACKEND_URL: backend,
  SAVIA_PUBLIC_ORIGIN: origin,
  SAVIA_AUTH_SECRET: secret(),
  SAVIA_ENCRYPTION_KEY: secret(),
  SAVIA_CAPTCHA_SECRET: secret(),
  SAVIA_BOOTSTRAP_EMAIL: email,
  SAVIA_BOOTSTRAP_PASSWORD: password,
};

async function healthy(url) {
  const end = Date.now() + (url === backend ? 180_000 : 60_000);
  while (Date.now() < end) {
    if (url === origin && host.exitCode !== null)
      throw new Error("Hosting emulator exited before the server was ready.");
    const response = await fetch(url + "/health", {
      signal: AbortSignal.timeout(4000),
    }).catch(() => null);
    if (response?.ok) {
      if (url === origin) assert.equal((await response.json()).database, "ok");
      return;
    }
    await response?.body?.cancel();
    await wait(500);
  }
  throw new Error("Health check timed out for " + url);
}

let host;
async function start() {
  host = spawn(
    process.execPath,
    ["hosting-emulator.cjs", "--output-dir", "dist"],
    {
      env,
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  host.stderr.on("data", (chunk) => {
    const message = chunk.toString().match(/Savia startup failed[^\n]*/)?.[0];
    if (message) console.error(message);
  });
  await healthy(origin);
}
async function stop() {
  if (!host || host.exitCode !== null) return;
  host.kill("SIGTERM");
  await once(host, "exit");
}

const cookies = new Map();
async function request(
  path,
  status,
  { method = "GET", body, guest = false, headers = {} } = {},
) {
  const form = body instanceof FormData || body instanceof URLSearchParams;
  const response = await fetch(origin + path, {
    method,
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
    headers: {
      origin,
      ...(!guest && cookies.size
        ? { cookie: Array.from(cookies.values()).join("; ") }
        : {}),
      ...(!form && body ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: form ? body : JSON.stringify(body),
  });
  assert.equal(
    response.status,
    status,
    method +
      " " +
      path.split("?")[0] +
      " returned " +
      response.status +
      ", expected " +
      status,
  );
  if (!guest)
    for (const header of response.headers.getSetCookie()) {
      const pair = header.split(";")[0];
      cookies.set(pair.split("=")[0], pair);
    }
  return response;
}
async function post(path, body, status = 200) {
  return (await request(path, status, { method: "POST", body })).json();
}

async function checkMcp() {
  const resource = origin + "/mcp";
  const metadata = await request(
    "/.well-known/oauth-protected-resource/mcp",
    200,
    { guest: true },
  );
  assert.equal((await metadata.json()).resource, resource);
  const challenge = await request("/mcp", 401, {
    method: "POST",
    body: {},
    guest: true,
  });
  assert.ok(
    challenge.headers
      .get("www-authenticate")
      ?.includes("oauth-protected-resource/mcp"),
  );

  // Exchange a genuine, disposable OAuth PKCE grant. The redirect stays
  // local to the test driver, and no browser cookie is sent to the MCP calls.
  const redirect_uri = "https://client.example/callback";
  const scope = "openid savia.api.read offline_access";
  const { client_id } = await post(
    "/api/auth/oauth2/register",
    {
      client_name: "Savia Amplify smoke test",
      redirect_uris: [redirect_uri],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      scope,
    },
    201,
  );
  const verifier = secret();
  const state = secret();
  const query = new URLSearchParams({
    client_id,
    redirect_uri,
    scope,
    resource,
    state,
    response_type: "code",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  });
  const authorization = await request(
    "/api/auth/oauth2/authorize?" + query,
    200,
    { headers: { accept: "application/json" } },
  );
  const destination = await authorization.json();
  assert.ok(destination.redirect);
  const consent = new URL(destination.url, origin);
  assert.ok(
    consent.origin === origin && consent.pathname === "/api/auth/consent",
  );
  const callback = new URL(
    (
      await post("/api/auth/oauth2/consent", {
        accept: true,
        oauth_query: consent.search.slice(1),
      })
    ).url,
  );
  assert.ok(callback.searchParams.get("state") === state);
  const token = await post(
    "/api/auth/oauth2/token",
    new URLSearchParams({
      grant_type: "authorization_code",
      client_id,
      redirect_uri,
      resource,
      code_verifier: verifier,
      code: callback.searchParams.get("code"),
    }),
  );
  assert.ok(token.access_token);
  async function send(id, method, params) {
    return (
      await request("/mcp", 200, {
        method: "POST",
        guest: true,
        body: { jsonrpc: "2.0", id, method, params },
        headers: {
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-03-26",
          authorization: "Bearer " + token.access_token,
        },
      })
    ).text();
  }
  const init = await send(1, "initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "amplify-test", version: "1" },
  });
  assert.ok(init.includes("capabilities"));
  assert.ok(
    (await send(2, "tools/list", {})).includes("savia_list_studio_collections"),
  );
}

async function hash(stream) {
  const digest = createHash("sha256");
  for await (const chunk of stream) digest.update(chunk);
  return digest.digest("hex");
}

async function checkOffice() {
  const build = (await readdir("dist/static/office/runtime")).find((name) =>
    name.startsWith("zeta-"),
  );
  assert.ok(build);
  for (const name of ["soffice.wasm", "soffice.data"]) {
    const path = "/office/runtime/" + build + "/" + name;
    const response = await request(path, 200);
    assert.equal(response.headers.get("content-encoding"), "gzip");
    assert.equal(
      response.headers.get("content-type"),
      name.endsWith("wasm") ? "application/wasm" : "application/octet-stream",
    );
    // fetch decodes Content-Encoding. Verify the bytes that reach the browser.
    assert.equal(
      await hash(response.body),
      await hash(createReadStream("dist/static" + path).pipe(createGunzip())),
    );
  }
  await request("/office/missing.js", 404);
  assert.match(
    (await request("/site.webmanifest", 200)).headers.get("content-type"),
    /manifest\+json/,
  );
}

async function checkHook() {
  const worker = new Worker(
    "./dist/compute/savia/app/apps/self-hosted/src/hook-worker.ts",
    {
      workerData: {
        code: 'req.setBody(req.getBody() + " ready");',
        payload: { body: "Hook", values: {}, response: "" },
        cpuMs: 250,
        memoryBytes: 8 * 1024 * 1024,
      },
      execArgv: ["--experimental-strip-types"],
    },
  );
  try {
    const [message] = await once(worker, "message", {
      signal: AbortSignal.timeout(10_000),
    });
    assert.equal(message.result?.body, "Hook ready");
  } finally {
    await worker.terminate();
  }
}

function totp(uri) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let value = 0,
    bits = 0;
  const bytes = [];
  for (const char of new URL(uri).searchParams
    .get("secret")
    .replace(/=+$/, "")) {
    const n = alphabet.indexOf(char);
    assert.ok(n >= 0);
    value = (value << 5) | n;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 255);
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const digest = createHmac("sha1", Buffer.from(bytes))
    .update(counter)
    .digest();
  return String(
    (digest.readUInt32BE(digest.at(-1) & 15) & 0x7fffffff) % 1_000_000,
  ).padStart(6, "0");
}

try {
  await healthy(backend);
  console.log("Amplify local backend ready.");
  await start();
  const shell = await (await request("/my-day", 200)).text();
  assert.match(shell, /id="root"/);
  assert.equal(
    await (await request("/auth/callback?state=fixture", 200)).text(),
    shell,
  );
  const script = shell.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(script);
  assert.match(
    (await request(script, 200)).headers.get("content-type"),
    /javascript/,
  );
  await request("/assets/missing.js", 404);
  assert.equal(
    (await request("/sw.js", 200)).headers.get("cache-control"),
    "no-store",
  );
  assert.equal(
    (await request("/register", 200)).headers.get("referrer-policy"),
    "no-referrer",
  );
  assert.equal(
    (await request("/office/example", 200)).headers.get(
      "cross-origin-embedder-policy",
    ),
    "require-corp",
  );
  await request("/v1/tenants", 401);
  await request("/v1/tenants", 421, {
    headers: { "x-forwarded-host": "outside.example.test" },
  });
  assert.match(
    (await request("/api/auth/login", 200)).headers.get("content-type"),
    /html/,
  );
  console.log(
    "Hosting routes, assets, origin checks and anonymous access passed.",
  );
  await checkOffice();
  await checkHook();
  console.log("Office runtime downloads and isolated request hook passed.");
  const authorizations = await Promise.all(
    Array.from({ length: 6 }, () =>
      request("/api/auth/admin/authorize", 302, { guest: true }),
    ),
  );
  const locations = authorizations.map((response) => {
    const location = new URL(response.headers.get("location"), origin);
    assert.ok(
      location.origin === origin && location.pathname === "/api/auth/login",
    );
    return location.href;
  });
  assert.equal(new Set(locations).size, authorizations.length);
  console.log("Concurrent admin sign-ins returned distinct login redirects.");
  await post("/api/auth/sign-in/email", { email, password });
  await request("/v1/tenants", 403);
  const { totpURI } = await post("/api/auth/two-factor/enable", {
    password,
    method: "totp",
  });
  await post("/api/auth/two-factor/verify-totp", { code: totp(totpURI) });
  await checkMcp();
  console.log(
    "MCP discovery, OAuth token exchange and authenticated tool listing passed.",
  );
  const id = randomUUID().replaceAll("-", "").slice(0, 10);
  const tenant = (
    await post(
      "/v1/tenants",
      {
        name: "Amplify " + id,
        idSlug: "amplify-" + id,
        initialUser: {
          email: id + "@example.test",
          firstName: "Smoke",
          lastName: "Test",
          role: "tenant_admin",
          temporaryPassword: secret() + "-Aa1!",
          emailVerified: true,
        },
      },
      201,
    )
  ).data;
  const base = "/v1/dynamic-crm/" + tenant.id + "/api";
  const collection = "amplify_" + id;
  await post(
    base + "/objects",
    {
      name: collection,
      label: "Amplify fixture",
      config: {
        version: 2,
        fields: { name: { type: "Textbox", label: "Name", required: true } },
        fieldOrder: ["name"],
      },
    },
    201,
  );
  const record = (
    await post(base + "/records/" + collection, { name: "Initial" }, 201)
  ).data;
  const recordPath = base + "/records/" + collection + "/" + record.id;
  await request(recordPath, 200, {
    method: "PATCH",
    body: { name: "Persisted", _version: record._version },
  });
  await request(recordPath, 401, { guest: true });
  await request("/v1/realtime/ticket", 503, {
    method: "POST",
    body: { tenantId: tenant.id, topics: ["records"] },
  });
  const contents = "Savia PostgreSQL object " + id;
  const form = new FormData();
  form.append(
    "file",
    new File([contents], "fixture.txt", { type: "text/plain" }),
  );
  const file = (
    await post(base + "/files/" + collection + "/" + record.id, form, 201)
  ).data;
  const download = base + "/file/" + file.id + "/download";
  await request(download, 401, { guest: true });
  console.log(
    "MFA, tenant creation, record update, attachment and permission checks passed.",
  );
  await stop();
  delete env.SAVIA_BOOTSTRAP_EMAIL;
  delete env.SAVIA_BOOTSTRAP_PASSWORD;
  await start();
  await request("/api/auth/admin/authorize", 302, { guest: true });
  assert.equal(
    (await (await request(recordPath, 200)).json()).data.name,
    "Persisted",
  );
  const sync = await (
    await request(base + "/local-sync/pull/" + collection, 200)
  ).json();
  assert.ok(
    sync.documents.some(
      (row) => row.id === record.id && row.name === "Persisted",
    ),
  );
  assert.equal(await (await request(download, 200)).text(), contents);
  console.log(
    "Session, record, sync and file survived a restart without bootstrap credentials.",
  );
} finally {
  await stop();
}
