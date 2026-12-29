// Test-only transport for calls whose tool implementation lives in Bun.
// The actual QuickJS executor and guest runtime still run in workerd.
import { RpcTarget } from "cloudflare:workers";
import { FlowsExecutor as RealExecutor } from "../../../apps/hook-executor/src/index";
export { FlowsExecutor } from "../../../apps/hook-executor/src/index";

class HostDispatcher extends RpcTarget {
  constructor(
    private binding: Fetcher,
    private token: string,
  ) {
    super();
  }

  async call(name: string, args: string): Promise<string> {
    const response = await this.binding.fetch("https://tools.internal/call", {
      method: "POST",
      body: JSON.stringify({ token: this.token, name, args }),
    });
    if (!response.ok) throw new Error("Test tool dispatcher unavailable");
    return response.text();
  }
}

export default {
  async fetch(request: Request, env: { TOOL_DISPATCH: Fetcher }) {
    const { code, token, options } = (await request.json()) as {
      code: string;
      token: string;
      options?: { timeoutMs?: number };
    };
    const result = await RealExecutor.prototype.execute.call(
      null,
      code,
      new HostDispatcher(env.TOOL_DISPATCH, token) as never,
      options,
    );
    return Response.json(result);
  },
};
