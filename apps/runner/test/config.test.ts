import { expect, it } from "bun:test";
import { OperatorError, parseRunnerConfig } from "../src/config";

const token = "savia_runner_" + "x".repeat(43);

it("normalizes the stored origin and returns only the two supported fields", () => {
  const config = JSON.stringify({
    origin: " HTTPS://SAVIA.TEST:443/ ",
    token,
    extra: true,
  });
  expect(parseRunnerConfig(config)).toEqual({
    origin: "https://savia.test",
    token,
  });
  for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
    const origin = "http://" + host + ":8787";
    expect(parseRunnerConfig(JSON.stringify({ origin, token })).origin).toBe(
      origin,
    );
  }
});

it("rejects malformed configuration before it can be used to contact a server", () => {
  for (const invalid of [
    null,
    42,
    {},
    { origin: 4, token },
    ...[
      null,
      "",
      token.slice(1),
      token.slice(0, -1),
      token + "x",
      token.slice(0, -1) + "!",
    ].map((value) => ({ origin: "https://savia.test", token: value })),
  ]) {
    expect(() => parseRunnerConfig(JSON.stringify(invalid))).toThrow(
      "Invalid configuration",
    );
  }
  expect(() => parseRunnerConfig("{")).toThrow(SyntaxError);
});

it("rejects untrusted runner origins without including the input in the operator message", () => {
  for (const origin of [
    "http://savia.test",
    "https://user@savia.test",
    "https://savia.test/path",
    "https://savia.test/?q=1",
    "invalid",
  ]) {
    const parse = () => parseRunnerConfig(JSON.stringify({ origin, token }));
    expect(parse).toThrow(OperatorError);
    expect(parse).toThrow(
      "Use the Savia HTTPS origin, or HTTP on localhost for testing.",
    );
  }
});
