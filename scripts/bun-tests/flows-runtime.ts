import { plugin } from "bun";
import { resolve } from "node:path";

// Hosted workflow retries and sandboxes are exercised in the Workers suite.
// The pure runtime suite uses its existing import-only test doubles.
const stubs = resolve(import.meta.dir, "../../apps/flows/packages/runtime/src/__test-stubs__");
plugin({
  name: "savia-flows-runtime",
  setup(build) {
    build.onResolve({ filter: /^cloudflare:workflows$/ }, () => ({
      path: resolve(stubs, "cloudflare-workflows.ts"),
    }));
    build.onResolve({ filter: /^@cloudflare\/sandbox$/ }, () => ({
      path: resolve(stubs, "cloudflare-sandbox.ts"),
    }));
  },
});
