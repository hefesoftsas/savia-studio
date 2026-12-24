import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { verify } from "./verify.mjs";

await verify();
// Bundle the official emulator separately so a Linux Docker host needs
// neither pnpm nor a checkout. It must never ship as part of dist.
const manifest = fileURLToPath(
  import.meta.resolve("@aws-amplifygen3/deployment-manifest"),
);
await build({
  entryPoints: [join(dirname(manifest), "../cjs/emulator/hosting-emulator.js")],
  platform: "node",
  target: "node24",
  format: "cjs",
  bundle: true,
  outfile: fileURLToPath(
    new URL("./.amplify/hosting-emulator.cjs", import.meta.url),
  ),
});
