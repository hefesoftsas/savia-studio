import { createExecutionPolicy } from "../../../apps/flows/api/src/services/execution-policy";

export async function flowPolicyControl(request: Request, instance: any) {
  const { scenario, id, config, params, instanceExists } =
    (await request.json()) as any;
  const env = instance.env;
  const previous = { ...env };
  const run = instance.runWorkflow;
  const terminate = instance.terminateWorkflow;
  let creates = 0;
  try {
    Object.assign(env, config);
    instance.runWorkflow = async () => {
      creates++;
      return id;
    };
    const policy = createExecutionPolicy(env);
    const admit = () =>
      policy.admit({
        executionId: id,
        organizationId: "quota-test-org",
        workflowId: "quota-test-workflow",
        nodeCount: 1,
      });
    if (scenario === "cancel") {
      await admit();
      instance.terminateWorkflow = async () => {};
      await instance.cancelWorkflow(id);
      const row = await env.DB.prepare(
        "SELECT state, active FROM savia_flows_execution_policy WHERE id = ?",
      )
        .bind(id)
        .first();
      return Response.json({ row });
    }
    if (scenario === "pending" || scenario === "terminal") {
      env.EXECUTE = {
        get: async () => {
          if (scenario === "pending" || !instanceExists)
            throw new Error("instance not found");
          return {};
        },
      };
      await admit();
      if (scenario === "terminal") await policy.release(id, true);
    }
    try {
      const result = await instance.executeWorkflow(params, id);
      return Response.json({ result, creates });
    } catch (error) {
      return Response.json({
        error: error instanceof Error ? error.message : String(error),
        creates,
      });
    }
  } finally {
    for (const key of Object.keys(env)) if (!(key in previous)) delete env[key];
    Object.assign(env, previous);
    instance.runWorkflow = run;
    instance.terminateWorkflow = terminate;
  }
}
