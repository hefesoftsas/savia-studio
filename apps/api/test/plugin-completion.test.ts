import { describe, expect, it, vi } from "vitest";
import { APICallError } from "ai";
import {
  createPluginCompletionService,
  PluginCompletionError,
} from "../src/assistant/plugin-completion";

function configuration() {
  return {
    assertTenantAdministrator: vi.fn(async () => undefined),
    effectiveConfigurationForTenant: vi.fn(async () => ({
      apiKey: "server-only-key",
      model: "selected/model",
    })),
    effectiveConfigurationForPlatformTenant: vi.fn(async () => ({
      apiKey: "server-only-key",
      model: "selected/model",
    })),
  };
}

describe("plugin completion service", () => {
  it("returns the sanitized provider completion", async () => {
    const generateText = vi.fn(async () => ({ text: "  setValue(1);" }));
    const service = createPluginCompletionService(configuration() as never, {
      generateText: generateText as never,
    });

    await expect(
      service.complete({
        principalId: "author-1",
        tenantId: 4,
        prefix:
          "function Counter() { const [v, setValue] = React.useState(0); ",
        suffix: " }",
      }),
    ).resolves.toEqual({ completion: "setValue(1);" });
    expect(generateText.mock.calls[0]?.[0].maxOutputTokens).toBe(256);
    expect(generateText.mock.calls[0]?.[0].maxRetries).toBe(0);
    expect(generateText.mock.calls[0]?.[0].system).toContain("no import");
    expect(generateText.mock.calls[0]?.[0].model.modelId).toBe(
      "selected/model",
    );
  });

  it("uses the explicitly selected Companion Runner model", async () => {
    const runnerModel = { modelId: "muse-spark-1.3-contributor" };
    const resolveCompanionModel = vi.fn(async (principalId: string) => {
      expect(principalId).toBe("author-1");
      return runnerModel as never;
    });
    const generateText = vi.fn(async () => ({ text: "runner completion" }));
    const runnerConfiguration = {
      assertTenantAdministrator: vi.fn(async () => undefined),
      effectiveConfigurationForTenant: vi.fn(async () => ({
        model: "selected/model",
      })),
    };
    const service = createPluginCompletionService(
      runnerConfiguration as never,
      { generateText: generateText as never, resolveCompanionModel },
    );

    await expect(
      service.complete({
        principalId: "author-1",
        tenantId: 4,
        prefix: "const value = ",
        suffix: ";",
        provider: "companion-runner",
      }),
    ).resolves.toEqual({ completion: "runner completion" });
    expect(resolveCompanionModel).toHaveBeenCalledWith("author-1");
    expect(generateText.mock.calls[0]?.[0].model).toBe(runnerModel);
    expect(generateText.mock.calls[0]?.[0].maxOutputTokens).toBe(512);
  });

  it("allows the selected desktop Runner a longer, bounded deadline", async () => {
    const timeouts: number[] = [];
    const timeoutSpy = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation((milliseconds) => {
        timeouts.push(milliseconds);
        return new AbortController().signal;
      });
    try {
      const service = createPluginCompletionService(
        {
          assertTenantAdministrator: vi.fn(async () => undefined),
          effectiveConfigurationForTenant: vi.fn(async () => ({
            model: "selected/model",
          })),
        } as never,
        {
          generateText: vi.fn(async () => ({
            text: "runner completion",
          })) as never,
          resolveCompanionModel: vi.fn(
            async () => ({ modelId: "runner" }) as never,
          ),
        },
      );
      await service.complete({
        principalId: "author-1",
        tenantId: 4,
        prefix: "const value = ",
        suffix: ";",
        provider: "companion-runner",
      });
    } finally {
      timeoutSpy.mockRestore();
    }
    expect(timeouts).toContain(50_000);
  });

  it("does not fall back when the selected Companion Runner is unavailable", async () => {
    const generateText = vi.fn();
    const runnerConfiguration = {
      assertTenantAdministrator: vi.fn(async () => undefined),
      effectiveConfigurationForTenant: vi.fn(async () => ({
        model: "selected/model",
      })),
    };
    const service = createPluginCompletionService(
      runnerConfiguration as never,
      {
        generateText: generateText as never,
        resolveCompanionModel: vi.fn(async () => undefined),
      },
    );

    await expect(
      service.complete({
        principalId: "author-1",
        tenantId: 4,
        prefix: "const value = ",
        suffix: ";",
        provider: "companion-runner",
      }),
    ).rejects.toMatchObject({ code: "PLUGIN_COMPLETION_UNAVAILABLE" });
    expect(generateText).not.toHaveBeenCalled();
  });

  it("strips import lines forbidden by the plugin source policy", async () => {
    const generateText = vi.fn(async () => ({
      text: 'import { x } from "y";\nsetValue(x);',
    }));
    const service = createPluginCompletionService(configuration() as never, {
      generateText: generateText as never,
    });

    await expect(
      service.complete({
        principalId: "author-1",
        tenantId: 4,
        prefix: "const x = 1; ",
        suffix: "",
      }),
    ).resolves.toEqual({ completion: "setValue(x);" });
  });

  it("does not call the provider without a configured key", async () => {
    const generateText = vi.fn();
    const service = createPluginCompletionService(
      {
        assertTenantAdministrator: vi.fn(async () => undefined),
        effectiveConfigurationForTenant: vi.fn(async () => ({
          model: "selected/model",
        })),
      } as never,
      { generateText: generateText as never },
    );

    await expect(
      service.complete({
        principalId: "author-1",
        tenantId: 4,
        prefix: "const x = ",
        suffix: "",
      }),
    ).rejects.toMatchObject({
      code: "PLUGIN_COMPLETION_NOT_CONFIGURED",
    });
    expect(generateText).not.toHaveBeenCalled();
  });

  it("maps provider timeouts without leaking details", async () => {
    const service = createPluginCompletionService(configuration() as never, {
      generateText: vi.fn(async () => {
        throw new APICallError({
          message: "private-provider-response",
          url: "https://openrouter.ai/api/v1/chat/completions",
          requestBodyValues: {},
          responseBody: "private-provider-response",
          statusCode: 504,
        });
      }) as never,
    });

    const error = await service
      .complete({
        principalId: "author-1",
        tenantId: 4,
        prefix: "const x = ",
        suffix: "",
      })
      .catch((reason: unknown) => reason as Error);
    expect(error).toMatchObject({ code: "PLUGIN_COMPLETION_TIMEOUT" });
    expect(error.message).not.toContain("private-provider-response");
  });

  it("rejects oversized contexts", async () => {
    const generateText = vi.fn();
    const service = createPluginCompletionService(configuration() as never, {
      generateText: generateText as never,
    });

    await expect(
      service.complete({
        principalId: "author-1",
        tenantId: 4,
        prefix: "x".repeat(8001),
        suffix: "",
      }),
    ).rejects.toBeInstanceOf(PluginCompletionError);
    expect(generateText).not.toHaveBeenCalled();
  });
});
