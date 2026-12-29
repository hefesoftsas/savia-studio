declare module "cloudflare:test" {
  export const env: Cloudflare.Env;

  export interface D1Migration {
    name: string;
    queries: string[];
  }

  export function applyD1Migrations(
    db: D1Database,
    migrations: D1Migration[],
    migrationsTableName?: string,
  ): Promise<void>;

  export function listDurableObjectIds<T>(
    namespace: DurableObjectNamespace<T>,
  ): Promise<DurableObjectId[]>;

  export interface WorkflowInstanceIntrospector {
    waitForStepResult(step: { name: string; index?: number }): Promise<unknown>;
    waitForStatus(
      status:
        | "queued"
        | "running"
        | "paused"
        | "errored"
        | "terminated"
        | "complete"
        | "waiting"
        | "waitingForPause"
        | "unknown",
    ): Promise<void>;
    getOutput(): Promise<unknown>;
    getError(): Promise<unknown>;
    dispose(): Promise<void>;
    [Symbol.asyncDispose](): Promise<void>;
  }

  export function introspectWorkflowInstance(
    workflow: Workflow,
    instanceId: string,
  ): Promise<WorkflowInstanceIntrospector>;
}
