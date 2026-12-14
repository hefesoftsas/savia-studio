import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { mkdir, mkdtemp, open, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { DOMParser, onErrorStopParsing } from "@xmldom/xmldom";
import { apiOrigin } from "@savia/companion/runner-origin";
import {
  listRunnerJobs,
  processNextRegisteredRunnerJob,
  type RunnerTaskRegistry,
} from "@savia/companion/runner-api";
import { extractOfficeDocumentText } from "@savia/companion/runner-office";
import {
  createRunnerAiTasks,
  type RunnerInference,
} from "@savia/companion/runner-tasks";
import { version } from "../package.json";

const tokenPattern = /^savia_runner_[A-Za-z0-9_-]{43}$/;
const configPath =
  process.env.SAVIA_RUNNER_CONFIG ||
  join(
    process.env.XDG_CONFIG_HOME || join(homedir(), ".config"),
    "savia-runner",
    "runner.json",
  );
const helperPath =
  process.env.SAVIA_RUNNER_INFERENCE ||
  fileURLToPath(new URL("./savia-runner-inference", import.meta.url));
const pollIntervalMs = 5_000;
const retryIntervalMs = 15_000;
const maxConfigBytes = 4096;
const maxHelperResponseBytes = 3 * 1024 * 1024;

type RunnerConfig = { origin: string; token: string };

class OperatorError extends Error {}

function originFor(input: string): string {
  try {
    return apiOrigin(input);
  } catch {
    throw new OperatorError(
      "Use the Savia HTTPS origin, or HTTP on localhost for testing.",
    );
  }
}

async function loadConfig(): Promise<RunnerConfig> {
  try {
    const file = await open(
      configPath,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const details = await file.stat();
      if (!details.isFile() || (details.mode & 0o077) !== 0) {
        throw new OperatorError(
          "Runner credentials require a regular file with private permissions (0600).",
        );
      }
      const buffer = Buffer.alloc(maxConfigBytes + 1);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
      if (bytesRead > maxConfigBytes)
        throw new Error("Invalid configuration length");
      const data = JSON.parse(buffer.subarray(0, bytesRead).toString("utf8"));
      if (
        typeof data?.origin !== "string" ||
        typeof data?.token !== "string" ||
        !tokenPattern.test(data.token)
      ) {
        throw new Error("Invalid configuration");
      }
      return { origin: originFor(data.origin), token: data.token };
    } finally {
      await file.close();
    }
  } catch (error) {
    if (error instanceof OperatorError) throw error;
    throw new OperatorError(
      "Runner configuration could not be read. Run savia-runner pair again.",
    );
  }
}

async function saveConfig(config: RunnerConfig): Promise<void> {
  try {
    const parent = dirname(configPath);
    await mkdir(parent, { recursive: true, mode: 0o700 });
    const temp = await mkdtemp(join(parent, ".pair-"));
    try {
      const staged = join(temp, "runner.json");
      await writeFile(staged, JSON.stringify(config) + "\n", {
        mode: 0o600,
        flag: "wx",
      });
      await rename(staged, configPath);
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  } catch {
    throw new OperatorError(
      "Could not save Runner credentials. Check the configuration directory permissions.",
    );
  }
}

async function readToken(): Promise<string> {
  if (process.stdin.isTTY) {
    const silentOutput = new Writable({
      write(_chunk, _encoding, done) {
        done();
      },
    });
    const reader = createInterface({
      input: process.stdin,
      output: silentOutput,
      terminal: true,
    });
    process.stderr.write("Paste the Savia Runner key and press Enter: ");
    try {
      return (await reader.question("")).trim();
    } finally {
      reader.close();
      process.stderr.write("\n");
    }
  }
  let input = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    const newline = chunk.indexOf("\n");
    input += newline < 0 ? chunk : chunk.slice(0, newline);
    if (input.length > 128) break;
    if (newline >= 0) break;
  }
  return input.trim();
}

async function verifyConnection(config: RunnerConfig): Promise<void> {
  let status = 0;
  try {
    const reply = await listRunnerJobs(
      config.origin,
      config.token,
      async (...params) => {
        const response = await fetch(...params);
        status = response.status;
        return response;
      },
    );
    if (!Array.isArray(reply?.data)) throw new Error("Invalid Runner response");
  } catch {
    if (status === 401 || status === 403)
      throw new OperatorError(
        "Savia rejected the Runner key. Create or renew this installation's key in Savia.",
      );
    throw new OperatorError(
      "Could not reach the Savia Runner API. Check the HTTPS origin and network.",
    );
  }
}

type HelperOperation =
  | Parameters<RunnerInference>[0]
  | "runner_ai_ready"
  | "runner_audio_conversion_ready";

function infer<T>(
  operation: HelperOperation,
  args: Record<string, unknown> = {},
  signal?: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error("Native Runner inference failed."));
    if (signal?.aborted) return fail();
    // A process group lets cancellation stop the converter along with its parent.
    const child = spawn(helperPath, [], {
      detached: true,
      stdio: ["pipe", "pipe", "ignore"],
    });
    const kill = () => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH")
          child.kill("SIGKILL");
      }
    };
    const timeout = setTimeout(kill, 75_000);
    signal?.addEventListener("abort", kill, { once: true });
    const chunks: Buffer[] = [];
    let length = 0;
    child.stdout.on("data", (chunk: Buffer) => {
      length += chunk.length;
      if (length > maxHelperResponseBytes) kill();
      else chunks.push(chunk);
    });
    child.stdin.on("error", kill);
    child.on("error", fail);
    child.on("close", (code) => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", kill);
      if (code !== 0 || signal?.aborted || length > maxHelperResponseBytes)
        return fail();
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as T);
      } catch {
        fail();
      }
    });
    child.stdin.end(JSON.stringify({ operation, args }));
  });
}

async function localCapabilities() {
  const [ai, conversion] = await Promise.all([
    infer<boolean>("runner_ai_ready").catch(() => false),
    infer<boolean>("runner_audio_conversion_ready").catch(() => false),
  ]);
  return { ai: ai === true, conversion: conversion === true };
}

function taskRegistry({
  ai,
  conversion,
}: Awaited<ReturnType<typeof localCapabilities>>): RunnerTaskRegistry {
  const diagnostic = {
    capability: "diagnostic",
    run: async () => ({
      platform: process.platform === "darwin" ? "macos" : process.platform,
      arch: process.arch,
      version,
    }),
  };
  if (!ai) return { diagnostic };

  const parser = new DOMParser({ onError: onErrorStopParsing });
  const handlers = createRunnerAiTasks(infer, (bytes, extension) =>
    extractOfficeDocumentText(bytes, extension, (source) => {
      // The shared extractor uses the XML DOM's tag, node and attribute APIs.
      return parser.parseFromString(
        source,
        "application/xml",
      ) as unknown as XMLDocument;
    }),
  );
  return {
    diagnostic,
    "savia.ai.chat": handlers.chatTask,
    "savia.ai.vision": handlers.visionTask,
    "savia.ai.document": handlers.documentAnalysisTask,
    "savia.ai.whatsapp-pdf": handlers.whatsappPdfAnalysisTask,
    "savia.ai.office-document": handlers.officeDocumentAnalysisTask,
    ...(conversion
      ? {
          "savia.ai.transcription": handlers.transcriptionTask,
          "savia.ai.transcription-converted":
            handlers.convertedTranscriptionTask,
        }
      : {}),
  };
}

async function run(config: RunnerConfig, once: boolean): Promise<void> {
  const stop = new AbortController();
  const requestStop = () => stop.abort();
  process.once("SIGTERM", requestStop);
  process.once("SIGINT", requestStop);
  try {
    await verifyConnection(config);
    let nextProbe = 0;
    let capabilities = { ai: false, conversion: false };
    if (!once) console.log("Savia Runner is polling for jobs.");
    while (!stop.signal.aborted) {
      if (Date.now() >= nextProbe) {
        capabilities = await localCapabilities();
        nextProbe = Date.now() + 30_000;
      }
      if (stop.signal.aborted) break;
      let wait = pollIntervalMs;
      try {
        const handled = await processNextRegisteredRunnerJob(
          config.origin,
          config.token,
          taskRegistry(capabilities),
        );
        if (handled) console.log("Runner job processed.");
        else if (once) console.log("No matching job is queued.");
      } catch {
        if (once)
          throw new OperatorError(
            "Runner could not process the job. Check the Savia service and Runner key.",
          );
        console.error("Runner polling failed. Retrying shortly.");
        wait = retryIntervalMs;
      }
      if (once) break;
      await delay(wait, undefined, { signal: stop.signal }).catch((error) => {
        if (!stop.signal.aborted) throw error;
      });
    }
  } finally {
    process.off("SIGTERM", requestStop);
    process.off("SIGINT", requestStop);
  }
}

async function main(args: string[]) {
  const [command, flag, server] = args;
  if (
    args.length === 0 ||
    (args.length === 1 && ["help", "--help", "-h"].includes(command))
  ) {
    console.log(`Savia Runner ${version}
Usage:
  savia-runner pair --server <https://savia-host>
  savia-runner doctor
  savia-runner run
  savia-runner run-once
  savia-runner --version`);
    return;
  }
  if (args.length === 1 && command === "--version") {
    console.log(version);
    return;
  }
  if (args.length === 3 && command === "pair" && flag === "--server") {
    const origin = originFor(server);
    const token = await readToken();
    if (!tokenPattern.test(token))
      throw new OperatorError(
        "Enter the Savia Runner key issued for this installation.",
      );
    const config = { origin, token };
    await verifyConnection(config);
    await saveConfig(config);
    console.log("Savia Runner paired.");
    return;
  }
  if (args.length === 1 && ["doctor", "run", "run-once"].includes(command)) {
    const config = await loadConfig();
    if (command === "doctor") {
      await verifyConnection(config);
      console.log("Savia Runner API and key verified.");
      const { ai, conversion } = await localCapabilities();
      console.log(
        ai
          ? "OpenCode Go credentials available."
          : "OpenCode Go credentials unavailable.",
      );
      console.log(
        conversion
          ? "FFmpeg available."
          : "FFmpeg unavailable. Audio transcription is disabled.",
      );
      if (!ai || !conversion) process.exitCode = 1;
    } else {
      await run(config, command === "run-once");
    }
    return;
  }
  throw new OperatorError("Invalid arguments. Use savia-runner --help.");
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(
    error instanceof OperatorError
      ? error.message
      : "Savia Runner stopped because of an unexpected error.",
  );
  process.exitCode = 1;
});
