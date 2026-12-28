import { fitsSkillTool } from "./profile-limits";
import type { AgentRun } from "./agent-run";
import type { AgentToolName } from "./agent-library";
import type { buildRequest } from "./conversation";

type Input = ReturnType<typeof buildRequest>["request"];
type ToolOutput = { text: string; summary: string; plan?: string[] };

// Deliberately small arithmetic grammar. No execution of model-provided code.
export function calculate(source: string): number {
  if (source.length > 512) throw new Error("Invalid expression");
  let pos = 0;
  const peek = () => {
    while (pos < source.length && /\s/.test(source[pos])) pos++;
    return source[pos] ?? "";
  };
  function primary(depth: number): number {
    if (depth > 32) throw new Error("Expression too deep");
    const token = peek();
    if (token === "+" || token === "-") {
      pos++;
      return (token === "-" ? -1 : 1) * primary(depth + 1);
    }
    if (token === "(") {
      pos++;
      const value = sum(depth + 1);
      if (peek() !== ")") throw new Error("Unclosed group");
      pos++;
      return value;
    }
    const raw = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(source.slice(pos));
    if (!raw) throw new Error("Expected number");
    pos += raw[0].length;
    return checked(Number(raw[0]));
  }
  function checked(result: number) {
    if (!Number.isFinite(result)) throw new Error("Not finite");
    return result;
  }
  function product(depth: number) {
    let left = primary(depth);
    for (;;) {
      const op = peek();
      if (op !== "*" && op !== "/" && op !== "%") return left;
      pos++;
      const right = primary(depth);
      left = checked(
        op === "*" ? left * right : op === "/" ? left / right : left % right,
      );
    }
  }
  function sum(depth: number) {
    let left = product(depth);
    for (;;) {
      const op = peek();
      if (op !== "+" && op !== "-") return left;
      pos++;
      const right = product(depth);
      left = checked(op === "+" ? left + right : left - right);
    }
  }
  const value = sum(0);
  if (peek()) throw new Error("Unexpected token");
  return value;
}

function requireText(value: unknown, limit: number) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > limit ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(
      value,
    )
  )
    throw new Error("Invalid input");
  return value.trim();
}

export function runLocalTool(
  agent: AgentRun,
  request: Input,
  name: AgentToolName,
  args: Record<string, unknown>,
): ToolOutput {
  if (!agent.tools.includes(name)) throw new Error("Tool not selected");
  switch (name) {
    case "calculator": {
      const value = calculate(requireText(args.expression, 512));
      return { text: String(value), summary: String(value) };
    }
    case "clock": {
      const now = new Date();
      const summary = now.toLocaleString(agent.locale, {
        dateStyle: "medium",
        timeStyle: "short",
      });
      return {
        summary,
        text: JSON.stringify({
          utc: now.toISOString(),
          local: summary,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      };
    }
    case "plan": {
      if (
        !Array.isArray(args.items) ||
        !args.items.length ||
        args.items.length > 16
      )
        throw new Error("Invalid plan");
      const plan = args.items.map((item) => requireText(item, 256));
      return {
        summary: String(plan.length),
        plan,
        text: "Recorded " + plan.length + " steps.",
      };
    }
    case "read_skill": {
      const key = requireText(args.name, 128);
      const skill = agent.skills.find((s) => s.name === key);
      if (!skill || !fitsSkillTool(skill.instructions))
        throw new Error("Skill unavailable");
      return { summary: skill.name, text: skill.instructions };
    }
    case "search_text": {
      // Search only the user text and text files already included in this
      // exact delivery. Other branches, answer text and files on disk are out of scope.
      const query = requireText(args.query, 1024).toLowerCase();
      const matches: string[] = [];
      for (const message of request.messages) {
        if (message.role !== "user") continue;
        const parts =
          typeof message.content === "string"
            ? [message.content]
            : message.content.flatMap((p) =>
                p.type === "text" ? [p.text] : [],
              );
        for (const part of parts) {
          const lower = part.toLowerCase();
          let cursor = 0;
          while (matches.length < 8) {
            const found = lower.indexOf(query, cursor);
            if (found < 0) break;
            matches.push(
              part.slice(
                Math.max(0, found - 120),
                found + Math.min(query.length, 384) + 120,
              ),
            );
            cursor = found + query.length;
          }
          if (matches.length >= 8) break;
        }
        if (matches.length >= 8) break;
      }
      return {
        summary: String(matches.length),
        text: JSON.stringify({ untrustedExcerpts: matches }),
      };
    }
  }
}
