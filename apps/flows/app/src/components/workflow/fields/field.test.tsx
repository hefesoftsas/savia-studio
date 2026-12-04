import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Field } from "./field";

describe("tool workflow fields", () => {
  it("renders the Savia Agent provider as a labeled choice with the saved value", () => {
    const onChange = vi.fn();
    const html = renderToStaticMarkup(<Field
      parameter={{
        id: "inference_provider",
        name: "inference_provider",
        type: "string",
        description: "AI provider",
        enum: ["openrouter", "companion-runner"],
        enumLabels: {
          openrouter: "OpenRouter",
          "companion-runner": "Savia Companion Runner",
        },
      }}
      value="openrouter"
      onChange={onChange}
      onClear={vi.fn()}
    />);
    expect(html).toContain('<select aria-label="AI provider"');
    expect(html).toContain('<option value="openrouter" selected="">OpenRouter</option>');
    expect(html).toContain('<option value="companion-runner">Savia Companion Runner</option>');
  });
});
