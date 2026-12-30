// @vitest-environment node
import { createRequire } from "node:module";
import { evaluateExpression } from "@form-eng/core";
import { expect, it } from "vitest";

it("evaluates form expressions without enabling dynamic JavaScript compilation", async () => {
  expect(evaluateExpression("$values.quantity * 3 + 1", { quantity: 2 })).toBe(
    7,
  );
  expect(evaluateExpression('$values.name + "!"', { name: "Savia" })).toBe(
    "Savia!",
  );

  // Check the actual transitive module in both entry points used by the form engine.
  const engine = import.meta.resolve("@form-eng/core");
  const require = createRequire(engine);
  const esm = await import(import.meta.resolve("expr-eval", engine));
  for (const { Parser } of [require("expr-eval"), esm]) {
    const expression = Parser.parse("2 + 3");
    expect(expression.evaluate()).toBe(5);
    expect(() => expression.toJSFunction("")).toThrow(
      "Dynamic expression compilation is disabled",
    );
  }
});
