import { BaseAgentNode, buildAgentNodeType } from "./base-agent-node";

export const saviaAgentNodeId = "agent-savia";

export class SaviaAgentNode extends BaseAgentNode {
  protected static readonly agentConfig = {
    provider: "savia" as const,
    model: "workspace",
  };

  public static readonly nodeType = buildAgentNodeType({
    id: saviaAgentNodeId,
    name: "Savia Agent",
    description: "Run a tool-using agent through workspace OpenRouter or a connected Savia Companion Runner.",
    tags: ["AI", "Agent", "Savia", "OpenRouter", "Companion"],
    documentation: "OpenRouter uses the workspace's configured model and credentials. Companion uses Muse Ember 1.1 through the authorized principal's connected Runner. Tools are resolved and executed by Flows.",
    extraInputs: [{
      name: "inference_provider",
      type: "string",
      description: "AI provider",
      required: true,
      value: "openrouter",
      enum: ["openrouter", "companion-runner"],
      enumLabels: {
        openrouter: "OpenRouter",
        "companion-runner": "Savia Companion Runner",
      },
    }],
  });
}
