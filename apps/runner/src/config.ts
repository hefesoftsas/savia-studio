import { apiOrigin } from "@savia/companion/runner-origin";

export const tokenPattern = /^savia_runner_[A-Za-z0-9_-]{43}$/;

export type RunnerConfig = { origin: string; token: string };

export class OperatorError extends Error {}

export function originFor(input: string): string {
  try {
    return apiOrigin(input);
  } catch {
    throw new OperatorError(
      "Use the Savia HTTPS origin, or HTTP on localhost for testing.",
    );
  }
}

export function parseRunnerConfig(text: string): RunnerConfig {
  const data = JSON.parse(text);
  if (
    typeof data?.origin !== "string" ||
    typeof data?.token !== "string" ||
    !tokenPattern.test(data.token)
  ) {
    throw new Error("Invalid configuration");
  }
  return { origin: originFor(data.origin), token: data.token };
}
