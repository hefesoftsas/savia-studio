import assert from "node:assert/strict";
import test from "node:test";
import {
  requireSelfServiceRepository,
  verifySelfServiceCi,
} from "./self-service-ci.mjs";

const sha = "a".repeat(40);
const env = {
  GITHUB_REPOSITORY: "fork-owner/savia-studio",
  GITHUB_REPOSITORY_ID: "123456789",
  GITHUB_SHA: sha,
  GITHUB_REF: "refs/heads/main",
  GITHUB_EVENT_NAME: "workflow_dispatch",
};
const run = {
  id: 20,
  path: ".github/workflows/ci.yml",
  event: "push",
  head_sha: sha,
  head_branch: "main",
  repository: { full_name: env.GITHUB_REPOSITORY },
  head_repository: { full_name: env.GITHUB_REPOSITORY },
  status: "completed",
  conclusion: "success",
};

function responses(runs, head = sha) {
  return async (program, args) => {
    assert.equal(program, "gh");
    if (args[1].includes("/actions/workflows/ci.yml/runs"))
      return { stdout: JSON.stringify({ workflow_runs: runs }) };
    assert.equal(args[1], `repos/${env.GITHUB_REPOSITORY}/commits/main`);
    return { stdout: head + "\n" };
  };
}

test("reject upstream and malformed repository identities before any API calls", async () => {
  for (const change of [
    { GITHUB_REPOSITORY_ID: "1470838962" },
    { GITHUB_REPOSITORY: "hefesoftsas/savia-studio" },
    { GITHUB_REPOSITORY: "HEFESOFTSAS/renamed" },
    { GITHUB_REPOSITORY_ID: undefined },
    { GITHUB_REPOSITORY: "../other" },
    { GITHUB_REPOSITORY: undefined },
  ]) {
    const context = { ...env, ...change };
    assert.throws(() => requireSelfServiceRepository(context));
    await assert.rejects(
      verifySelfServiceCi({
        env: context,
        run: async () => assert.fail("must not call the API"),
      }),
      /separately owned/,
    );
  }
});

test("a fresh fork can run CI manually on main", async () => {
  for (const event of ["push", "workflow_dispatch"]) {
    assert.deepEqual(
      await verifySelfServiceCi({
        env,
        run: responses([{ ...run, event }]),
      }),
      { runId: run.id, sha },
    );
  }
});

test("reject stale, foreign, failed, pending, or untrusted CI evidence", async () => {
  for (const change of [
    { event: "pull_request" },
    { head_sha: "b".repeat(40) },
    { head_branch: "other" },
    { path: ".github/workflows/deploy.yml" },
    { repository: { full_name: "other/repo" } },
    { head_repository: { full_name: "other/repo" } },
    { status: "in_progress" },
    { conclusion: "failure" },
  ]) {
    await assert.rejects(
      verifySelfServiceCi({ env, run: responses([{ ...run, ...change }]) }),
      /Current main/,
    );
  }
  await assert.rejects(
    verifySelfServiceCi({
      env,
      run: responses([run, { ...run, id: 21, conclusion: "failure" }]),
    }),
    /Current main/,
  );
  await assert.rejects(
    verifySelfServiceCi({ env, run: responses([run], "b".repeat(40)) }),
    /Current main/,
  );
  await assert.rejects(
    verifySelfServiceCi({ env: { ...env, GITHUB_REF: "refs/heads/other" } }),
    /manual main/,
  );
});
