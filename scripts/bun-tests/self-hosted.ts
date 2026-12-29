import { createRequire } from "node:module";
import { mock } from "bun:test";

// Bun's built-in undici shim ignores the custom Agent. Exercise the installed
// Node transport so the DNS-rebinding tests run the real connection lookup.
const fromServer = createRequire(
  new URL("../../apps/self-hosted/package.json", import.meta.url),
);
const transport = fromServer("undici/index.js");
mock.module("undici", () => transport);
