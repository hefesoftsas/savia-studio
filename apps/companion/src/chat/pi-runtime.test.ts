import { describe, it, expect } from "vitest";
import {
  availableAgents,
  emptyAgentLibrary,
  newAgentId,
  newSkillId,
} from "./agent-library";
import {
  newTrace,
  prepareAgent,
  reconcileSelection,
  traceSchema,
  type AgentTrace,
  type AgentRun,
} from "./agent-run";
import { calculate, runLocalTool } from "./agent-tools";
import { runPi, type ToolResult } from "./pi-runtime";
import { directory, placeholders } from "./catalog";
import {
  newThread,
  addPrompt,
  buildRequest,
  defaults,
  historySchema,
  emptyLibrary,
  addAnswers,
} from "./conversation";

const choices = directory(placeholders()).choices;
const choice = choices.get("muse-ember-1.1")!;
const custom = {
  agents: [
    {
      id: newAgentId(),
      name: "Analyst",
      description: "Check data",
      instructions: "Be concise.",
      skills: [] as string[],
      tools: [
        "calculator",
        "clock",
        "search_text",
        "plan",
        "read_skill",
      ] as AgentRun["tools"],
    },
  ],
  skills: [
    {
      id: newSkillId(),
      name: "private-check",
      description: "Check evidence",
      instructions: "Be precise about numbers.",
    },
  ],
};
const library = availableAgents(custom, "en");
const settings = {
  ...defaults(),
  model: choice.model,
  agentId: custom.agents[0].id,
  skillIds: [custom.skills[0].id],
  instructions: "Keep it short.",
};
const agent = prepareAgent(settings, library, "en")!;
const thread = addPrompt(newThread(settings), "Compute five plus seven.", []);
const { request } = buildRequest(
  thread,
  thread.head!,
  choice.model,
  agent.instructions,
);
const call = (id: string, name: string, args: Record<string, unknown>) => ({
  id,
  name,
  arguments: args,
});
const usage = { promptTokens: 7, completionTokens: 5 };
const calls = (...items: ReturnType<typeof call>[]) => ({
  text: "",
  finishReason: "toolCalls",
  calls: items,
  usage,
});
const finish = { text: "Twelve.", finishReason: "stop", usage };

describe("Agent configuration and data boundaries", () => {
  it("inlines long UTF-8 skills and defers only those that fit the result budget", () => {
    const long = {
      ...custom.skills[0],
      id: newSkillId(),
      name: "long-skill",
      instructions: "á".repeat(16_385),
    };
    const mixed = { ...library, skills: [...library.skills, long] };
    const direct = prepareAgent(
      { ...settings, skillIds: [long.id] },
      mixed,
      "es",
    )!;
    expect(direct.tools).not.toContain("read_skill");
    expect(direct.instructions).toContain(long.instructions);
    const both = prepareAgent(
      { ...settings, skillIds: [long.id, ...settings.skillIds] },
      mixed,
      "en",
    )!;
    expect(both.tools).toContain("read_skill");
    expect(both.instructions).toContain(long.instructions);
    expect(both.instructions).not.toContain(custom.skills[0].instructions);
    expect(() =>
      runLocalTool(both, request, "read_skill", { name: long.name }),
    ).toThrow();
    expect(
      runLocalTool(both, request, "read_skill", { name: custom.skills[0].name })
        .text,
    ).toBe(custom.skills[0].instructions);
  });

  it("applies only selected instructions and reads a skill only on request", () => {
    expect(prepareAgent(defaults(), library, "en")).toBeUndefined();
    expect(request.messages[0].content).toContain("Keep it short.");
    expect(request.messages[0].content).toContain("private-check");
    expect(JSON.stringify(request)).not.toContain("Be precise");
    expect(
      runLocalTool(agent, request, "read_skill", { name: "private-check" })
        .text,
    ).toContain("Be precise");
    expect(() =>
      runLocalTool(agent, request, "read_skill", { name: "source-review" }),
    ).toThrow();
    expect(() =>
      runLocalTool({ ...agent, tools: [] }, request, "clock", {}),
    ).toThrow();
    const direct = prepareAgent(
      { ...settings, agentId: undefined },
      library,
      "en",
    )!;
    expect(direct.instructions).toContain("Be precise");
    expect(direct.tools).toEqual([]);
    expect(
      prepareAgent({ ...settings, skillIds: [] }, library, "en")!.tools,
    ).not.toContain("read_skill");
  });

  it("keeps the selected settings, optional library and public activity in opted-in history only", () => {
    const run = newTrace(agent);
    const done = addAnswers(thread, [
      {
        id: crypto.randomUUID(),
        parent: thread.head!,
        model: choice.model,
        role: "assistant",
        text: "Done",
        finish: "stop",
        run,
      },
    ]);
    const data = { ...emptyLibrary(), agentLibrary: custom, threads: [done] };
    expect(historySchema.parse(data)).toEqual(data);
    expect(
      historySchema.safeParse({
        ...data,
        agentLibrary: { ...custom, token: "no" },
      }).success,
    ).toBe(false);
    expect(traceSchema.safeParse({ ...run, transcript: "no" }).success).toBe(
      false,
    );
    const cleaned = reconcileSelection(
      settings,
      availableAgents(emptyAgentLibrary(), "en"),
    );
    expect(cleaned.agentId).toBeUndefined();
    expect(cleaned.skillIds).toEqual([]);
    expect(() =>
      prepareAgent(settings, availableAgents(emptyAgentLibrary(), "en"), "en"),
    ).toThrow();
  });

  it("searches only user text included in the request and keeps matches out of public activity", () => {
    const scope: typeof request = {
      messages: [
        { role: "system", content: "system needle" },
        { role: "assistant", content: "assistant needle" },
        {
          role: "user",
          content: [
            { type: "text", text: "visible Needle" },
            {
              type: "image_url",
              image_url: { url: "data:image/png;base64,needle" },
            },
          ],
        },
      ],
    };
    const result = runLocalTool(agent, scope, "search_text", {
      query: "needle",
    });
    expect(JSON.parse(result.text).untrustedExcerpts).toEqual([
      "visible Needle",
    ]);
    expect(result.summary).toBe("1");
  });

  it("evaluates bounded arithmetic without executable syntax", () => {
    expect(calculate("-(4 + 6) * (-3.5) / 2")).toBe(17.5);
    expect(calculate("2 + .5e1 % 3")).toBe(4);
    for (const invalid of [
      "1/0",
      "2+",
      "x",
      "1;window.alert(1)",
      "(4)7",
      "0/0",
      "1e999",
      "(".repeat(40) + "1" + ")".repeat(40),
    ])
      expect(() => calculate(invalid)).toThrow();
  });
});

describe("Pi agent loop with native transport", () => {
  it("executes a batch sequentially, passes only its results and accumulates actual usage", async () => {
    const steps: ToolResult[][] = [];
    const trace: AgentTrace[] = [];
    const answer = await runPi(
      agent,
      choice,
      request,
      new AbortController().signal,
      async (results) => {
        steps.push(results);
        if (steps.length === 1)
          return calls(
            call("a", "calculator", { expression: "5+7" }),
            call("b", "read_skill", { name: "private-check" }),
          );
        if (steps.length === 2)
          return calls(call("c", "plan", { items: ["Review", "Share"] }));
        return finish;
      },
      (e) => trace.push(e),
    );
    expect(steps).toEqual([
      [],
      [
        { id: "a", text: "12", isError: false },
        { id: "b", text: custom.skills[0].instructions, isError: false },
      ],
      [{ id: "c", text: "Recorded 2 steps.", isError: false }],
    ]);
    expect(answer).toEqual({
      ...finish,
      usage: { promptTokens: 21, completionTokens: 15 },
    });
    const last = traceSchema.parse(trace.at(-1));
    expect(last.turns).toBe(3);
    expect(last.tools.map((t) => t.state)).toEqual(["done", "done", "done"]);
    expect(last.tools[2].plan).toEqual(["Review", "Share"]);
    expect(JSON.stringify(trace)).not.toContain("Be precise");
    expect(JSON.stringify(trace)).not.toContain("5+7");
  });
  it("surfaces a recoverable failure without leaking arguments and never fabricates partial usage", async () => {
    const progress: AgentTrace[] = [];
    const result = await runPi(
      agent,
      choice,
      request,
      new AbortController().signal,
      async (results) => {
        if (!results.length)
          return calls(call("bad", "calculator", { expression: "secret" }));
        expect(results[0].isError).toBe(true);
        expect(results[0].text).not.toContain("secret");
        return { ...finish, usage: undefined };
      },
      (e) => progress.push(e),
    );
    expect(result.usage).toBeUndefined();
    expect(progress.at(-1)?.tools[0].state).toBe("error");
  });
  it("blocks unauthorized tools, malformed results, duplicate calls and excessive loops", async () => {
    for (const reply of [
      calls(call("id", "execute", {})),
      calls(call("id", "clock", {}), call("id", "clock", {})),
      calls(),
      {},
    ]) {
      await expect(
        runPi(
          agent,
          choice,
          request,
          new AbortController().signal,
          async () => reply,
          () => {},
        ),
      ).rejects.toThrow("CHAT_AGENT_INVALID_RESPONSE");
    }
    let count = 0;
    await expect(
      runPi(
        agent,
        choice,
        request,
        new AbortController().signal,
        async () => calls(call("t" + ++count, "clock", {})),
        () => {},
      ),
    ).rejects.toThrow("CHAT_AGENT_LIMIT");
    expect(count).toBe(6);
  });
  it("stops before another model request when cancelled during local work", async () => {
    const abort = new AbortController();
    let count = 0;
    await expect(
      runPi(
        agent,
        choice,
        request,
        abort.signal,
        async () => {
          count++;
          return calls(call("a", "clock", {}));
        },
        (trace) => {
          if (trace.tools.length) abort.abort();
        },
      ),
    ).rejects.toThrow("CHAT_CANCELLED");
    expect(count).toBe(1);
  });
});
