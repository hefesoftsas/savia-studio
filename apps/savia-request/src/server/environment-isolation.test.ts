import { expect, it } from "vitest";
import { environmentVariables } from "./request-options";
it("keeps other environment credentials out of the active variable map, including base", () => {
  const variables = [
    { key: "key", secret: true, value: "base" },
    { key: "env.test.key", secret: true, value: "test" },
    { key: "env.production.key", secret: true, value: "production" },
  ];
  expect(environmentVariables(variables)).toEqual([variables[0]]);
  expect(environmentVariables(variables, "test")).toEqual([
    { ...variables[0], value: "test" },
  ]);
  expect(environmentVariables(variables, "development")).toEqual([
    variables[0],
  ]);
  expect(() =>
    environmentVariables(
      [
        ...variables,
        { key: "env.production.key", secret: false, value: "public" },
      ],
      "production",
    ),
  ).toThrow(/secreto/);
});
