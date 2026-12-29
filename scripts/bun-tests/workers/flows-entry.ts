// The test worker exposes controls on real Durable Objects only.
import { MailboxDO as RealMailbox } from "../../../apps/flows/api/src/durable-objects/mailbox-do";
import { env } from "cloudflare:workers";
import { d1Control } from "./d1-control";
import { WorkflowAgent as RealWorkflowAgent } from "../../../apps/flows/api/src/durable-objects/workflow-agent/workflow-agent";
import { flowAgentControl } from "./flow-agent-control";
import { flowPolicyControl } from "./flow-policy-control";
import { flowStorageControl } from "./flow-storage-control";
export * from "../../../apps/flows/api/src/test-entry";

export default {
  fetch(request: Request) {
    if (new URL(request.url).pathname === "/__savia_test/d1")
      return d1Control(request);
    const name = request.headers.get("x-savia-test-agent");
    if (!name || request.headers.get("upgrade") !== "websocket")
      return new Response("Not found", { status: 404 });
    const namespace = (env as any).WORKFLOW_AGENT as DurableObjectNamespace;
    return namespace.get(namespace.idFromName(name)).fetch(request);
  },
};

export class MailboxDO extends RealMailbox {
  async fetch(request: Request) {
    if (new URL(request.url).pathname === "/__savia_test/storage")
      return flowStorageControl(request, this.ctx.storage);
    return new Response("Not found", { status: 404 });
  }
}

export class WorkflowAgent extends RealWorkflowAgent {
  private async observeCloses(
    connections: any[],
    operation: () => Promise<void>,
  ) {
    const events: { code: number; reason: string }[] = [];
    const originals = connections.map((connection) => {
      const close = connection.close;
      connection.close = function (code: number, reason: string) {
        events.push({ code, reason });
        return close.call(this, code, reason);
      };
      return close;
    });
    try {
      await operation();
    } finally {
      connections.forEach((connection, index) => {
        connection.close = originals[index];
      });
      if (events.length)
        await (this as unknown as { ctx: DurableObjectState }).ctx.storage.put(
          "__savia_test_close_code",
          events.at(-1)!.code,
        );
    }
  }

  async onConnect(connection: any, ctx: any) {
    return this.observeCloses([connection], () =>
      super.onConnect(connection, ctx),
    );
  }

  async editorSessionExpiryCallback() {
    const connections = [...(this as any).getConnections()];
    return this.observeCloses(connections, () =>
      super.editorSessionExpiryCallback(),
    );
  }

  async fetch(request: Request) {
    if (new URL(request.url).pathname === "/__savia_test/storage")
      return flowStorageControl(
        request,
        (this as unknown as { ctx: DurableObjectState }).ctx.storage,
      );
    if (new URL(request.url).pathname === "/__savia_test/agent")
      return flowAgentControl(request, this);
    if (new URL(request.url).pathname === "/__savia_test/policy")
      return flowPolicyControl(request, this);
    return super.fetch(request);
  }
}
