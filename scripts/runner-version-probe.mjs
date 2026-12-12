import assert from "node:assert/strict";
import { isolatedRunnerFixture } from "./runner-fixture.mjs";
import {
  claimRunnerJob,
  completeRunnerJob,
  createRunnerDiagnostic,
  listRunnerJobs,
  processNextRegisteredRunnerJob,
} from "../apps/companion/src/runner-api";
const workspace = { recordingsEnabled: true, activeTenantFor: () => undefined };
const {
  sql,
  origin,
  send,
  accounts: [token],
} = await isolatedRunnerFixture(process.argv[2] === "current", workspace);
try {
  for (const section of [
    "pages",
    "bookings",
    "companion-recordings",
    "my-day",
    null,
  ]) {
    sql
      .prepare(
        "UPDATE studio_extension_installations SET enabled=(id=?) WHERE tenant_id='tenant:101'",
      )
      .run(section ? "custom.personal-" + section : "none");
    if (section === "companion-recordings") {
      workspace.recordingsEnabled = false;
      assert.deepEqual(
        (await listRunnerJobs(origin, token, send)).sections,
        [],
      );
      workspace.recordingsEnabled = true;
    }
    const inventory = await listRunnerJobs(origin, token, send);
    assert.deepEqual(inventory.sections, section ? [section] : []);
  }
  const { data: job } = await createRunnerDiagnostic(origin, token, send);
  const registered = {
    diagnostic: {
      capability: "diagnostic",
      run: async () => ({ platform: "linux", arch: "x86_64", version: "test" }),
    },
  };
  const api = {
    claimRunnerJob: (o, t, caps) => claimRunnerJob(o, t, caps, send),
    completeRunnerJob: (o, t, completion) =>
      completeRunnerJob(o, t, completion, send),
  };
  assert(await processNextRegisteredRunnerJob(origin, token, registered, api));
  assert.equal(
    (await listRunnerJobs(origin, token, send)).data.find(
      (item) => item.id === job.id,
    )?.state,
    "succeeded",
  );
} finally {
  sql.close();
}
