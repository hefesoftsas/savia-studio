import type { RequestFlow } from "./types";

type Finding = {
  index: number;
  target: "body" | "checks" | "variables" | "run";
  message: string;
  blockLive?: boolean;
};

// Check only the host. A placeholder in a path does not make a sample host real.
export function isSampleDestination(
  url: string,
  input: Record<string, string>,
  rows?: Record<string, string>[],
) {
  const key = /^\{\{([^}]+)\}\}$/.exec(url)?.[1];
  if (key && Object.hasOwn(input, key)) {
    if (rows)
      return rows.some((row) =>
        isSampleHost(Object.hasOwn(row, key) ? row[key] : input[key]),
      );
    return isSampleHost(input[key]);
  }
  return isSampleHost(url);
}

function isSampleHost(url: string) {
  try {
    return new URL(url).hostname.replace(/\.$/, "") === "example.invalid";
  } catch {
    return false;
  }
}

// Local hints only. The runner owns dynamic interpolation and provider validation.
// Never interpolate or return user values, URLs, scripts or credentials here.
export function requestPreflight(
  flow: RequestFlow,
  input: Record<string, string>,
  mode: "mock" | "live",
  environment?: string,
) {
  const findings: Finding[] = [];
  const variables = new Map(flow.variables.map((v) => [v.key, v]));
  const outputs = new Set<string>();
  let scripted = false;
  flow.steps.forEach((step, index) => {
    const url = step.url.trim();
    if (!url.includes("{{")) {
      let parsed: URL | undefined;
      try {
        parsed = new URL(url);
      } catch {
        /* Invalid destinations are reported below. */
      }
      if (
        !parsed ||
        !["https:", "http:"].includes(parsed.protocol) ||
        parsed.username ||
        parsed.password
      )
        findings.push({
          index,
          target: "body",
          message: "Usa una URL HTTP o HTTPS sin credenciales.",
        });
    }
    if (mode === "live" && isSampleDestination(url, input))
      findings.push({
        index,
        target: "body",
        message: "Cambia el destino de ejemplo o elige Simulado.",
        blockLive: true,
      });
    if (
      step.bodyType === "json" &&
      !["HEAD", "GET"].includes(step.method) &&
      step.body.trim() &&
      !step.body.includes("{{")
    ) {
      try {
        JSON.parse(step.body);
      } catch {
        findings.push({
          index,
          target: "body",
          message: "Corrige el JSON del cuerpo de la solicitud.",
        });
      }
    }
    if (step.outputs?.some((o) => !o.key.trim() || !o.path.trim()))
      findings.push({
        index,
        target: "checks",
        message: "Completa la ruta y la variable de cada salida.",
      });
    scripted ||= Boolean(step.pre?.trim());
    const fields = [
      step.url,
      step.body,
      ...Object.values(step.headers),
      step.auth?.username,
      step.auth?.password,
    ];
    const missing = new Set<Finding["target"]>();
    for (const field of fields)
      for (const [, key] of (field ?? "").matchAll(/\{\{([^}]+)\}\}/g)) {
        if (outputs.has(key) || key.endsWith("secondSurname")) continue;
        const v =
          (environment
            ? variables.get("env." + environment + "." + key)
            : undefined) ?? variables.get(key);
        if (v) {
          if (!v.value && !(v.secret && (mode === "mock" || v.configured)))
            missing.add("variables");
        } else if (Object.hasOwn(flow.input, key)) {
          if (!Object.hasOwn(input, key) || input[key] === "")
            missing.add("run");
        } else if (!scripted) missing.add("variables");
      }
    for (const target of missing)
      findings.push({
        index,
        target,
        message:
          target === "run"
            ? "Completa las entradas que usa este paso."
            : "Revisa las variables sin valor y las referencias de este paso.",
      });
    for (const output of step.outputs ?? []) outputs.add(output.key);
    scripted ||= Boolean(step.post?.trim());
  });
  return findings;
}
