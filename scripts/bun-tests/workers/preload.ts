import { afterAll } from "bun:test";
import "./web-compat";
import { installWorkerdIntl } from "./intl";
import { startWorkers, applyD1Migrations } from "./runtime";
import type { Project } from "./projects";

// Bun test sets NODE_ENV=test. Better Auth disables origin checks in that
// mode, while the original workerd environment has no NODE_ENV or TEST.
delete process.env.NODE_ENV;
delete process.env.TEST;

const project = process.env.SAVIA_BUN_WORKERS_PROJECT as Project;
const bundle = process.env.SAVIA_BUN_WORKERS_BUNDLE;
if (!project || !bundle)
  throw new Error("Run Workers tests with scripts/bun-tests/workers/run.ts");
const { env, mf, listDurableObjectIds } = await startWorkers(project, bundle);

// The constructors are used only as base classes when application modules are
// imported on the host. Durable Objects themselves run in the real workerd.
class WorkerEntrypoint {
  constructor(
    public ctx: unknown,
    public env: unknown,
  ) {}
}
class DurableObject extends WorkerEntrypoint {}
class WorkflowEntrypoint extends WorkerEntrypoint {}
class RpcTarget {}
class NonRetryableError extends Error {}
const workflows = { NonRetryableError };
const email = {
  EmailMessage: class {
    constructor() {
      throw new Error("EmailMessage is available only in workerd");
    }
  },
};
const exports = new Proxy(
  {},
  {
    get(_target, name) {
      throw new Error(
        `Worker export ${String(name)} is available only in workerd`,
      );
    },
  },
);
const workers = {
  env,
  WorkerEntrypoint,
  DurableObject,
  WorkflowEntrypoint,
  RpcTarget,
  exports,
};
// The Workflows binding exposes the same introspection operations used by the
// Workers test pool. All status and step data come from the running workflow.
async function introspectWorkflowInstance(workflow: any, instanceId: string) {
  if (!workflow || !instanceId)
    throw new Error("Workflow binding and instance id are required");
  const dispose = () => workflow.unsafeAbort(instanceId, "Instance dispose");
  return {
    waitForStepResult: ({ name, index }: { name: string; index?: number }) =>
      workflow.unsafeWaitForStepResult(instanceId, name, index),
    waitForStatus: async (status: string) => {
      if (status !== "queued")
        await workflow.unsafeWaitForStatus(instanceId, status);
    },
    getOutput: () => workflow.unsafeGetOutputOrError(instanceId, true),
    getError: () => workflow.unsafeGetOutputOrError(instanceId, false),
    dispose,
    [Symbol.asyncDispose]: dispose,
  };
}
const test = {
  env,
  applyD1Migrations,
  listDurableObjectIds,
  introspectWorkflowInstance,
};
Bun.plugin({
  name: "savia-workerd-bindings",
  setup(build) {
    if (project === "flows-api") {
      // The previous Flows test configuration aliases this unused container
      // dependency. Fail if a test actually tries to exercise it.
      build.onResolve({ filter: /^@cloudflare\/sandbox$/ }, () => ({
        path: "sandbox",
        namespace: "savia-unused",
      }));
      build.onLoad({ filter: /.*/, namespace: "savia-unused" }, () => {
        const unavailable = () => {
          throw new Error(
            "Cloudflare Sandbox is unavailable in these unit tests",
          );
        };
        return {
          loader: "object",
          exports: {
            getSandbox: unavailable,
            Sandbox: class {
              constructor() {
                unavailable();
              }
            },
          },
        };
      });
    }
    build.onResolve(
      { filter: /^cloudflare:(workers|test|workflows|email)$/ },
      ({ path }) => ({
        path,
        namespace: "savia-workerd",
      }),
    );
    build.onLoad({ filter: /.*/, namespace: "savia-workerd" }, ({ path }) => ({
      loader: "object",
      exports:
        path === "cloudflare:workers"
          ? workers
          : path === "cloudflare:test"
            ? test
            : path === "cloudflare:workflows"
              ? workflows
              : email,
    }));
  },
});
if (project === "flows-api") await import("../../../apps/flows/api/test/setup");

const restoreIntl = process.env.SAVIA_BUN_WORKERS_FILE?.endsWith(
  "/booking-calendar.test.ts",
)
  ? installWorkerdIntl(await mf.ready)
  : undefined;
afterAll(async () => {
  restoreIntl?.();
  await mf.dispose();
});
