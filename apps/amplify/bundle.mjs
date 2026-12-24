// Produce a private, portable NAS test kit. Only dist/ is a hosting artifact.
import "./prepare-smoke.mjs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const cwd = fileURLToPath(new URL(".", import.meta.url));
const archive = "savia-amplify-basic.tar.gz";
const location = join(cwd, ".amplify", archive);
await copyFile(
  join(cwd, "../../docs/guides/aws-amplify.md"),
  join(cwd, ".amplify/README.md"),
);
execFileSync(
  "tar",
  [
    ...(process.platform === "darwin" ? ["--no-xattrs"] : []),
    "-czf",
    location,
    "dist",
    "amplify.jsonc",
    "smoke.sh",
    "test/smoke.mjs",
    ".amplify/hosting-emulator.cjs",
    "-C",
    ".amplify",
    "README.md",
  ],
  { cwd, env: { ...process.env, COPYFILE_DISABLE: "1" } },
);
const hash = createHash("sha256");
for await (const chunk of createReadStream(location)) hash.update(chunk);
const checksum = hash.digest("hex");
await writeFile(location + ".sha256", checksum + "  " + archive + "\n");
console.log("NAS test kit:", location, "\nSHA-256:", checksum);
