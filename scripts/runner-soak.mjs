// Synthetic in-process workload. No server credentials, sockets, or disk database.
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { OpenAPIHono } from "@hono/zod-openapi";
import { registerCompanionRunnerRoutes } from "../apps/api/src/companion-runner/routes";
import {
  authenticateRunnerCredential,
  createRunnerCredential,
} from "../apps/api/src/companion-runner/credentials";
import {
  processNextRegisteredRunnerJob,
  listRunnerJobs,
  claimRunnerJob,
  completeRunnerJob,
  createRunnerDiagnostic,
  resumeRunnerDiagnostic,
} from "../apps/companion/src/runner-api";
const duration = Number(process.argv[2] ?? 60);
assert(Number.isInteger(duration) && duration > 0 && duration <= 86400);
const sql = new DatabaseSync(":memory:");
sql.exec(SAVIA_TEST_MIGRATIONS);
const db = {
  prepare(query) {
    const statement = sql.prepare(query);
    let params = [];
    return {
      bind(...values) {
        params = values;
        return this;
      },
      async first() {
        return statement.get(...params) ?? null;
      },
      async all() {
        return {
          results: statement.all(...params),
          success: true,
          meta: { changes: 0 },
        };
      },
      async run() {
        return { results: [], success: true, meta: statement.run(...params) };
      },
    };
  },
  async batch(statements) {
    return Promise.all(statements.map((statement) => statement.all()));
  },
};
const app = new OpenAPIHono();
app.use("*", async (c, next) => {
  const actor = await authenticateRunnerCredential(c.req.raw, db).catch(
    () => null,
  );
  if (!actor) return c.body(null, 401);
  c.set("actor", actor);
  await next();
});
registerCompanionRunnerRoutes(app, db, {
  authorize: ({ kind }) => kind === "diagnostic",
});
const origin = "http://127.0.0.1:8787";
const send = (url, init) => app.request(url, init);
const accounts = [];
const screens = ["my-day", "pages"];
for (const [index, screen] of screens.entries()) {
  const id = "synthetic-" + index,
    tenant = index + 101,
    scope = "tenant:" + tenant,
    plugin = "custom.personal-" + screen;
  const now = new Date().toISOString();
  sql
    .prepare(
      "INSERT INTO tenants(id,id_slug,name,is_active,created_at,updated_at,kind) VALUES(?,?,?,1,?,?,'commercial')",
    )
    .run(tenant, id, id, now, now);
  sql
    .prepare(
      "INSERT INTO identity_principal(id,issuer,subject,email,display_name,created_at,updated_at) VALUES(?,'test',?,?,?,?,?)",
    )
    .run(id, id, id + "@example.test", id, now, now);
  sql
    .prepare(
      "INSERT INTO identity_tenant_membership(id,principal_id,tenant_id,role,is_active,created_at,updated_at) VALUES(?,?,?,'viewer',1,?,?)",
    )
    .run(id, id, tenant, now, now);
  sql
    .prepare(
      "UPDATE studio_extension_installations SET enabled=(id=?) WHERE tenant_id=?",
    )
    .run(plugin, scope);
  const old = await createRunnerCredential(db, id);
  const { token, expiresAt } = await createRunnerCredential(db, id);
  const invalid = await send(origin + "/v1/companion/runner/jobs", {
    headers: { authorization: "Bearer " + old.token },
  });
  assert.equal(invalid.status, 401);
  const inventory = await listRunnerJobs(origin, token, send);
  assert.deepEqual(inventory.sections, [screen]);
  assert.equal(inventory.credentialExpiresAt, expiresAt);
  accounts.push(token);
}
let jobs = 0,
  executed = 0,
  receipts = 0,
  replays = 0,
  peak = 0,
  recoveries = 0,
  nextSample = 0;
const periodic = process.env.SAVIA_SOAK_PROGRESS === "1";
const result = { platform: "linux", arch: "x86_64", version: "test" };
const started = performance.now(),
  cpu = process.cpuUsage(),
  initial = process.memoryUsage().rss;
do {
  const token = accounts[jobs % 2],
    other = accounts[(jobs + 1) % 2];
  const { data: queued } = await createRunnerDiagnostic(origin, token, send);
  const foreign = await listRunnerJobs(origin, other, send);
  assert(!foreign.data.some((job) => job.id === queued.id));
  const disrupt = jobs % 1000 === 0;
  if (disrupt) {
    // Simulate a crashed client before running any handler. Force only this
    // synthetic lease to expire, then race two recovery requests.
    const { data: stale } = await claimRunnerJob(
      origin,
      token,
      ["diagnostic"],
      send,
    );
    assert.equal(stale.id, queued.id);
    sql
      .prepare("UPDATE companion_runner_jobs SET lease_expires_at=? WHERE id=?")
      .run("2000-01-01T00:00:00Z", queued.id);
    assert.equal(
      (await listRunnerJobs(origin, token, send)).data[0].canResume,
      true,
    );
    await assert.rejects(
      resumeRunnerDiagnostic(origin, other, queued.id, send),
    );
    const requests = await Promise.allSettled(
      [0, 1].map(() => resumeRunnerDiagnostic(origin, token, queued.id, send)),
    );
    assert.equal(
      requests.filter((item) => item.status === "fulfilled").length,
      1,
    );
    await assert.rejects(
      completeRunnerJob(
        origin,
        token,
        { id: queued.id, lease: stale.lease, result },
        send,
      ),
    );
  }
  let lostResponse = false;
  const api = {
    claimRunnerJob: (o, t, caps) => claimRunnerJob(o, t, caps, send),
    async completeRunnerJob(o, t, completion) {
      assert.equal(completion.id, queued.id);
      const response = await completeRunnerJob(o, t, completion, send);
      assert.equal(response.data.state, "succeeded");
      if (disrupt && !lostResponse) {
        lostResponse = true;
        replays++;
        await assert.rejects(completeRunnerJob(o, other, completion, send));
        throw "RUNNER_COMPLETION_TRANSIENT";
      }
      receipts++;
      return response;
    },
  };
  const registry = {
    diagnostic: {
      capability: "diagnostic",
      async run() {
        executed++;
        return result;
      },
    },
  };
  const workers = await Promise.all(
    [0, 1].map(() =>
      processNextRegisteredRunnerJob(origin, token, registry, api),
    ),
  );
  assert.equal(workers.filter(Boolean).length, 1);
  jobs++;
  if (disrupt) recoveries++;
  assert.equal(executed, jobs);
  assert.equal(receipts, jobs);
  peak = Math.max(peak, process.memoryUsage().rss);
  const elapsedMs = performance.now() - started;
  if (periodic && elapsedMs >= nextSample) {
    const usage = process.cpuUsage(cpu);
    console.error(
      JSON.stringify({
        sample: new Date().toISOString(),
        elapsedMs: Math.floor(elapsedMs),
        jobs,
        executed,
        receipts,
        replays,
        recoveries,
        duplicates: executed - jobs,
        rssBytes: process.memoryUsage().rss,
        cpuMicros: usage.user + usage.system,
      }),
    );
    nextSample = elapsedMs + 60000;
  }
  await delay(500);
} while (performance.now() - started < duration * 1000);
assert.equal(
  sql
    .prepare(
      "SELECT count(*) AS n FROM companion_runner_jobs WHERE state!='succeeded'",
    )
    .get().n,
  0,
);
sql.close();
const elapsed = performance.now() - started,
  usage = process.cpuUsage(cpu),
  finalRss = process.memoryUsage().rss;
console.log(
  JSON.stringify({
    seconds: Math.round(elapsed / 1000),
    elapsedMs: Math.floor(elapsed),
    recoveries,
    duplicates: executed - jobs,
    missingReceipts: jobs - receipts,
    jobs,
    executed,
    receipts,
    replays,
    initialRssMiB: Math.round(initial / 1048576),
    peakSampledRssMiB: Math.round(Math.max(initial, peak, finalRss) / 1048576),
    finalRssMiB: Math.round(finalRss / 1048576),
    cpuPercent: Math.round((usage.user + usage.system) / elapsed / 10),
  }),
);
