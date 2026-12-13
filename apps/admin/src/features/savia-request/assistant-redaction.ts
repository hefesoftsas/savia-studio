import type { RequestFlow } from "./types";
export function redactKnownValues(instruction: string, flow: RequestFlow) {
  const values = [
    ...Object.values(flow.input),
    ...flow.variables.map((variable) => variable.value),
    ...flow.steps.flatMap((step) => [
      step.url,
      step.body,
      ...Object.values(step.headers),
      step.auth?.username ?? "",
      step.auth?.password ?? "",
      step.oauth?.tokenUrl ?? "",
      step.oauth?.clientIdKey ?? "",
      step.oauth?.clientSecretKey ?? "",
    ]),
  ].filter((value) => value.trim().length > 0);
  const knownValuesRedacted = values.reduce(
    (text, value) => text.replaceAll(value, "[valor omitido]"),
    instruction,
  );
  return knownValuesRedacted
    .replace(
      /\b(bearer|basic)\s+[a-z0-9._~+/-]+=*/gi,
      "$1 [credencial omitida]",
    )
    .replace(/\b(?:https?:\/\/)[^\s"'<>]+/gi, "[URL omitida]")
    .replace(
      /\b(token|password|secret|api[_-]?key|authorization)\s*[:=]\s*[^\s,;]+/gi,
      "$1=[valor omitido]",
    );
}
