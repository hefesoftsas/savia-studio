import { jwtVerify } from "jose";
import { describe, expect, it, vi } from "vitest";
import {
  callSaviaInference,
  type SaviaInferenceRequest,
} from "./savia-inference-client";

const secret = "flows-inference-test-bridge-secret-at-least-32";
const inference: SaviaInferenceRequest = {
  provider: "companion-runner",
  system: "Generate a workflow plan.",
  messages: [{ role: "user", content: "Summarize the latest items." }],
  schema: { type: "object", properties: { answer: { type: "string" } } },
  maxTokens: 2048,
};
const identity = { principalId: "trusted-user-17", tenant: "tenant:101" };

describe("Savia workflow-generation inference client", () => {
  it("sends tool definitions and returns a validated provider tool call", async () => {
    const toolCall = { id: "call_1", name: "lookup", arguments: { name: "Ada" } };
    const request = {
      ...inference,
      tools: [{ name: "lookup", description: "Find a record", parameters: { type: "object" } }],
    };
    const fetcher = vi.fn(async (outgoing: Request) => {
      expect(await outgoing.json()).toEqual(request);
      return Response.json({
        data: { content: "", inputTokens: 12, outputTokens: 6, toolCalls: [toolCall] },
      });
    });
    await expect(callSaviaInference({
      SAVIA_HOST: { fetch: fetcher },
      SAVIA_FLOWS_BRIDGE_SECRET: secret,
    } as never, request, identity)).resolves.toMatchObject({
      toolCalls: [toolCall],
    });
  });

  it("signs the fixed request body, identity, audience, and short expiry", async () => {
    const fetcher = vi.fn(async (request: Request) => {
      const body = await request.text();
      const { payload, protectedHeader } = await jwtVerify(
        request.headers.get("authorization")!.slice(7),
        new TextEncoder().encode(secret),
        {
          algorithms: ["HS256"],
          issuer: "savia-flows",
          audience: "savia-flows-inference-host",
        },
      );
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(body),
      );
      expect(payload.bodyDigest).toBe(
        [...new Uint8Array(digest)]
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join(""),
      );
      expect(protectedHeader.alg).toBe("HS256");
      expect(payload.sub).toBe(identity.principalId);
      expect(payload.tenant).toBe(identity.tenant);
      expect(payload.exp! - payload.iat!).toBe(10);
      expect(request.url).toBe(
        "https://savia-host.internal/api/public/savia-flows/inference",
      );
      expect(JSON.parse(body)).toEqual(inference);
      return Response.json({
        data: { content: "A short plan.", inputTokens: 12, outputTokens: 6 },
      });
    });
    const signal = new AbortController().signal;

    await expect(
      callSaviaInference(
        {
          SAVIA_HOST: { fetch: fetcher },
          SAVIA_FLOWS_BRIDGE_SECRET: secret,
        } as never,
        inference,
        identity,
        signal,
      ),
    ).resolves.toEqual({
      content: "A short plan.",
      inputTokens: 12,
      outputTokens: 6,
    });
    expect(fetcher.mock.calls[0]?.[0].signal).toBe(signal);
  });

  it("rejects extra endpoint fields and invalid or pseudo identities before fetch", async () => {
    const fetcher = vi.fn();
    const env = {
      SAVIA_HOST: { fetch: fetcher },
      SAVIA_FLOWS_BRIDGE_SECRET: secret,
    } as never;
    await expect(
      callSaviaInference(
        env,
        { ...inference, path: "https://attacker.invalid/" } as never,
        identity,
      ),
    ).rejects.toThrow("Savia inference request is invalid");
    await expect(
      callSaviaInference(env, inference, { ...identity, principalId: "api" }),
    ).rejects.toThrow("Savia inference identity is incomplete");
    await expect(
      callSaviaInference(env, inference, {
        ...identity,
        tenant: "tenant:../x",
      }),
    ).rejects.toThrow("Savia inference identity is incomplete");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("fails closed when host binding or a sufficiently long bridge secret is absent", async () => {
    const fetcher = vi.fn();
    await expect(
      callSaviaInference(
        { SAVIA_FLOWS_BRIDGE_SECRET: secret } as never,
        inference,
        identity,
      ),
    ).rejects.toThrow("Savia inference is unavailable");
    await expect(
      callSaviaInference(
        {
          SAVIA_HOST: { fetch: fetcher },
          SAVIA_FLOWS_BRIDGE_SECRET: "short",
        } as never,
        inference,
        identity,
      ),
    ).rejects.toThrow("Savia inference is unavailable");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("hides host read failures and rejected response bodies", async () => {
    const readFailure = Object.assign(new Response(), {
      text: async () => {
        throw new Error("sensitive host details");
      },
    });
    const readFetcher = vi.fn(async () => readFailure);
    await expect(
      callSaviaInference(
        {
          SAVIA_HOST: { fetch: readFetcher },
          SAVIA_FLOWS_BRIDGE_SECRET: secret,
        } as never,
        inference,
        identity,
      ),
    ).rejects.toThrow("Savia inference response is unavailable");

    const rejectedFetcher = vi.fn(async () =>
      Response.json({ error: "sensitive provider detail" }, { status: 502 }),
    );
    await expect(
      callSaviaInference(
        {
          SAVIA_HOST: { fetch: rejectedFetcher },
          SAVIA_FLOWS_BRIDGE_SECRET: secret,
        } as never,
        inference,
        identity,
      ),
    ).rejects.toThrow("Savia inference host rejected the request");
  });
});
