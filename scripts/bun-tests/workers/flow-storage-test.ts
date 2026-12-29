import { createRequire } from "node:module";

// Miniflare depends on ws. Its client preserves close codes from workerd under Bun.
const requireApi = createRequire(
  new URL("../../../apps/api/package.json", import.meta.url),
);
const requireMiniflare = createRequire(requireApi.resolve("miniflare"));
export const WorkerdWebSocket = requireMiniflare("ws") as new (
  url: string,
  options: { headers: Record<string, string> },
) => WebSocket;

export type FetchStub = {
  fetch(input: string, init?: RequestInit): Promise<Response>;
};

/** Call a named storage operation on a real Flows Durable Object. */
export async function flowStorageTest<T>(
  stub: FetchStub,
  action: string,
  data: object = {},
): Promise<T> {
  const response = await stub.fetch(
    "https://object-test.internal/__savia_test/storage",
    {
      method: "POST",
      body: JSON.stringify({ action, ...data }),
    },
  );
  if (!response.ok)
    throw new Error(`Storage test control failed: ${response.status}`);
  const body = (await response.json()) as { result: T; error?: string };
  if (body.error !== undefined) throw new Error(body.error);
  return body.result;
}

export async function flowPolicyRequest(stub: FetchStub, input: object) {
  const response = await stub.fetch(
    "https://object-test.internal/__savia_test/policy",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  if (!response.ok)
    throw new Error(`Policy test control failed: ${response.status}`);
  return (await response.json()) as {
    error?: string;
    creates: number;
    result?: string;
    row?: unknown;
  };
}

export async function flowAgentRequest(
  stub: FetchStub,
  action: string,
  data: object = {},
) {
  const response = await stub.fetch(
    "https://object-test.internal/__savia_test/agent",
    {
      method: "POST",
      body: JSON.stringify({ action, ...data }),
    },
  );
  if (!response.ok)
    throw new Error(
      `Agent test control failed: ${response.status} ${await response.text()}`,
    );
  return (await response.json()) as boolean;
}

/** Observe the close code issued by the real agent's WebSocket handler.
 * The local HTTP bridge may omit a close sent during the upgrade itself.
 */
export async function waitForAgentClose(stub: FetchStub) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const code = await flowStorageTest<number | { $saviaType: string }>(
      stub,
      "get",
      { key: "__savia_test_close_code" },
    );
    if (typeof code === "number") return code;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Agent did not issue a WebSocket close in time");
}
