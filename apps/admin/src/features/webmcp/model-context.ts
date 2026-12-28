export type WebTool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: {
    readOnlyHint: boolean;
    consequentialHint: boolean;
    untrustedContentHint: boolean;
  };
  execute(input: unknown, options?: { signal?: AbortSignal }): Promise<unknown>;
};

export type ModelContext = {
  registerTool(
    tool: WebTool,
    options: { signal: AbortSignal },
  ): Promise<void> | void;
  unregisterTool?(name: string): void;
  waitForToolsUntil?(ready: Promise<unknown>): void;
};

/** WebMCP moved to document in Chrome 150. Never delegate tools to frames. */
export function browserModelContext(): ModelContext | undefined {
  if (
    typeof window === "undefined" ||
    window.isSecureContext === false ||
    window.top !== window
  )
    return;
  try {
    const context =
      (document as Document & { modelContext?: ModelContext }).modelContext ??
      (navigator as Navigator & { modelContext?: ModelContext }).modelContext;
    if (typeof context?.registerTool === "function") return context;
  } catch {
    // A browser policy may disable this experimental capability.
  }
}

/** A rejected registration must not interfere with another tool or the app. */
export async function registerTools(
  context: ModelContext,
  signal: AbortSignal,
  tools: WebTool[],
) {
  await Promise.allSettled(
    tools.map(async (tool) => {
      if (signal.aborted) return;
      const registered = context.registerTool(tool, { signal });
      if (registered) await registered;
      // Older synchronous implementations do not honor registration signals.
      if (context.unregisterTool && !signal.aborted) {
        signal.addEventListener(
          "abort",
          () => {
            try {
              context.unregisterTool?.(tool.name);
            } catch {
              /* Already removed. */
            }
          },
          { once: true },
        );
      }
    }),
  );
}
