export async function flowAgentControl(request: Request, instance: any) {
  const input = (await request.json()) as any;
  switch (input.action) {
    case "save-record":
      await instance.saveWorkflowRecord(input.record);
      break;
    case "cleanup-generation":
      await instance.generationCleanupCallback();
      break;
    case "save-generation":
      await instance.generation.saveWorkflow(
        input.workflow,
        input.examples,
        input.userId,
        input.organizationId,
        input.id,
      );
      break;
    default:
      throw new Error("Unknown agent test action");
  }
  return Response.json(true);
}
