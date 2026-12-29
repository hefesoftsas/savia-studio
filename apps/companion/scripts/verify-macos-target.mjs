import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [app, ...candidates] = process.argv.slice(2);
const config = JSON.parse(
  readFileSync(
    new URL("../src-tauri/tauri.conf.json", import.meta.url),
    "utf8",
  ),
);
const minimum = config.bundle.macOS.minimumSystemVersion;
const contents = join(app, "Contents");
const plist = (key) =>
  execFileSync(
    "/usr/libexec/PlistBuddy",
    ["-c", `Print :${key}`, join(contents, "Info.plist")],
    { encoding: "utf8" },
  ).trim();
assert.equal(
  plist("LSMinimumSystemVersion"),
  minimum,
  "Unexpected macOS minimum",
);
const binary = join(contents, "MacOS", plist("CFBundleExecutable"));
const packaged = readFileSync(binary);
// Cached builds may contain several helpers. Only inspect the one included
// by Rust's include_bytes! in the final signed executable.
const helper = candidates.find((file) => {
  const bytes = readFileSync(file);
  return bytes.length > 0 && packaged.includes(bytes);
});
assert.ok(helper, "Missing embedded macOS capture helper");
for (const file of [binary, helper]) {
  const arch = execFileSync("lipo", ["-archs", file], {
    encoding: "utf8",
  }).trim();
  assert.equal(arch, "arm64", "Expected an Apple silicon executable");
  const metadata = execFileSync("xcrun", ["vtool", "-show-build", file], {
    encoding: "utf8",
  });
  const version = metadata.match(/^\s*minos\s+([\d.]+)/m)?.[1];
  assert.equal(
    version,
    minimum,
    "Executable targets a different macOS version",
  );
}
console.log(
  `Verified Apple silicon app and capture helper for macOS ${minimum}.`,
);
