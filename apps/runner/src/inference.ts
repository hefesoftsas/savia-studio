import { spawn } from "node:child_process";

const maxHelperResponseBytes = 3 * 1024 * 1024;
const defaultTimeoutMs = 75_000;

/** Run the Rust helper in a process group so cancellation also stops FFmpeg. */
export function runNativeInference<T>(
  helperPath: string,
  operation: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
  timeoutMs = defaultTimeoutMs,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error("Native Runner inference failed."));
    if (signal?.aborted) return fail();

    // Serialize first. A malformed job must never leave a child waiting on stdin.
    let input: string;
    const start = () =>
      spawn(helperPath, [], {
        detached: true,
        stdio: ["pipe", "pipe", "ignore"],
      });
    let child: ReturnType<typeof start>;
    try {
      input = JSON.stringify({ operation, args });
      child = start();
    } catch {
      return fail();
    }
    let stopped = false;
    const kill = () => {
      if (stopped) return;
      stopped = true;
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH")
          child.kill("SIGKILL");
      }
    };
    const timeout = setTimeout(kill, timeoutMs);
    signal?.addEventListener("abort", kill, { once: true });
    if (signal?.aborted) kill();
    const chunks: Buffer[] = [];
    let length = 0;
    child.stdout.on("data", (chunk: Buffer) => {
      length += chunk.length;
      if (length > maxHelperResponseBytes) kill();
      else chunks.push(chunk);
    });
    child.stdin.on("error", kill);
    child.stdout.on("error", kill);
    const cleanup = () => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", kill);
    };
    child.once("error", () => {
      cleanup();
      fail();
    });
    child.once("close", (code) => {
      cleanup();
      if (stopped || code !== 0 || signal?.aborted) return fail();
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as T);
      } catch {
        fail();
      }
    });
    try {
      child.stdin.end(input);
    } catch {
      kill();
    }
  });
}
