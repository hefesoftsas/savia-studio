export type ActiveScreenContext = {
  route?: string;
  entityType?: string;
  entityId?: string;
  summary?: string;
  metadata?: Record<string, unknown>;
};

export type AssistantChatRequest = {
  principalId: string;
  /** Trusted tenant scope supplied by the authenticated dedicated host. */
  workspaceTenantId?: number;
  authorization: string;
  messages: unknown[];
  employeeId?: string;
  employeeHandle?: string;
  inferEmployeeFromMentions?: boolean;
  responseMode?: "text";
  provider?: "openrouter" | "companion-runner";
  model?: string;
  signal?: AbortSignal;
  trustedContext?: {
    kind: "recording" | "session";
    title: string;
    content: string;
  };
  activeScreenContext?: ActiveScreenContext;
};

export type AssistantActionRequest = {
  actionId: string;
  principalId: string;
  authorization: string;
  workspaceTenantId?: number;
};

export type AssistantActionResult =
  | { state: "completed"; result: unknown }
  | { state: "failed" }
  | { state: "cancelled" }
  | { state: "unavailable" };

export type AssistantService = {
  chat(request: AssistantChatRequest): Promise<Response>;
  confirmAction(
    request: AssistantActionRequest,
  ): Promise<AssistantActionResult>;
  cancelAction(
    request: Omit<AssistantActionRequest, "authorization">,
  ): Promise<AssistantActionResult>;
};
