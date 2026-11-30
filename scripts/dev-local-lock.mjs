import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const directory = join(tmpdir(), `savia-local-${process.getuid()}`);
mkdirSync(directory, { recursive: true, mode: 0o700 });
const lock = new DatabaseSync(join(directory, "stack.sqlite"));
try {
  // A kernel-backed lock releases even if the launcher exits unexpectedly.
  lock.exec("BEGIN IMMEDIATE");
} catch (error) {
  lock.close();
  if (error.code !== "ERR_SQLITE_ERROR" || error.errcode !== 5) throw error;
  console.error(
    "A local Savia stack is already starting or running. Stop it before starting another stack.",
  );
  process.exit(1);
}

try {
  const launcher = spawn(
    "sh",
    [
      fileURLToPath(new URL("./dev-local.sh", import.meta.url)),
      "--with-local-lock",
    ],
    { detached: true, stdio: "inherit" },
  );
  let stopping = false;
  let shutdownDeadline;
  let shutdownTimer;
  let forced = false;

  function signalStack(signal) {
    if (!launcher.pid) return false;
    try {
      return process.kill(-launcher.pid, signal);
    } catch (error) {
      if (error.code === "ESRCH") return false;
      // Darwin can report EPERM when all remaining group members have exited.
      if (
        process.platform === "darwin" &&
        error.code === "EPERM" &&
        (launcher.exitCode !== null || launcher.signalCode !== null)
      )
        return false;
      throw error;
    }
  }

  function forceStop() {
    if (forced) return;
    forced = true;
    signalStack("SIGKILL");
  }

  function stopStack(signal) {
    if (!signalStack(signal) || shutdownDeadline !== undefined) return;
    // Give the API supervisor time to shut down its detached Worker group.
    shutdownDeadline = performance.now() + 2_000;
    shutdownTimer = setTimeout(forceStop, 2_000);
  }

  for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"])
    process.on(signal, () => {
      if (stopping) return;
      stopping = true;
      // The shell may be waiting on a foreground build or migration.
      stopStack(signal);
    });
  const [code, signal] = await once(launcher, "exit");
  // A failed launcher or exited wrapper can leave descendants holding ports.
  stopStack("SIGTERM");
  if (shutdownDeadline !== undefined) {
    while (performance.now() < shutdownDeadline && signalStack(0))
      await pause(50);
    clearTimeout(shutdownTimer);
    if (signalStack(0)) {
      forceStop();
      // Allow the kernel to deliver SIGKILL before another launch probes ports.
      await pause(50);
    }
  }
  process.exitCode = code ?? (signal ? 128 + constants.signals[signal] : 1);
} finally {
  lock.close();
}
