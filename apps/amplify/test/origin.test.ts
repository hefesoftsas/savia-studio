import { expect, it } from "bun:test";
import { validateAmplifyOrigin } from "../src/origin";

const branch = "fixture-branch";
const publicHost = {
  canonicalHost: "savia.test",
  publicOrigin: "https://savia.test",
};

it("requires both a trusted HTTPS origin and a backend branch for hosted requests", () => {
  expect(() => validateAmplifyOrigin(publicHost, branch)).not.toThrow();
  for (const missing of [undefined, ""]) {
    expect(() => validateAmplifyOrigin(publicHost, missing)).toThrow(
      "backend branch",
    );
  }
  expect(() =>
    validateAmplifyOrigin(
      { ...publicHost, publicOrigin: "http://savia.test" },
      branch,
    ),
  ).toThrow("trusted HTTPS origin");
});

it("allows loopback during local development and rejects it for deployed branches", () => {
  for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
    const config = {
      canonicalHost: host,
      publicOrigin: "http://" + host + ":8080",
    };
    expect(() => validateAmplifyOrigin(config, undefined)).not.toThrow();
    expect(() => validateAmplifyOrigin(config, branch)).toThrow(
      "public HTTPS origin",
    );
  }
});
