import type { PluginAssistantProvider } from "./plugin-assistant";

let current: PluginAssistantProvider | null = null;
const listeners = new Set<() => void>();

export function getPluginAssistantProvider(): PluginAssistantProvider | null {
  return current;
}
export function subscribePluginAssistantProvider(
  listener: () => void,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function openPluginAssistantProvider(
  provider: PluginAssistantProvider,
): void {
  if (current && current.sessionId !== provider.sessionId) current.close();
  current = provider;
  for (const listener of listeners) listener();
}
export function closePluginAssistantProvider(sessionId: string): void {
  if (current?.sessionId !== sessionId) return;
  current = null;
  for (const listener of listeners) listener();
}
