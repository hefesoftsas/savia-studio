import type { RequestRun, RequestStep } from "./types";

export type RequestRepairCandidate = {
  id: string;
  title: string;
  summary: string;
  patch: Partial<RequestStep>;
};

function normalizePlaceholders(value: string) {
  return value.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (whole, key: string) => {
    const normalized = key.trim();
    return normalized ? `{{${normalized}}}` : whole;
  });
}

function removeTrailingJsonCommas(value: string) {
  let result = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (inString) {
      result += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      result += char;
      continue;
    }
    if (char === ",") {
      let next = i + 1;
      while (/\s/.test(value[next] ?? "")) next++;
      if (["}", "]"].includes(value[next] ?? "")) continue;
    }
    result += char;
  }
  return result;
}

function safeJsonRepair(body: string): string | undefined {
  try {
    JSON.parse(body);
    return undefined;
  } catch {
    const repaired = removeTrailingJsonCommas(body);
    if (repaired === body) return undefined;
    try {
      JSON.parse(repaired);
      return repaired;
    } catch {
      return undefined;
    }
  }
}

export function requestRepairCandidates(
  step: RequestStep | undefined,
  issue: RequestRun["steps"][number] | undefined,
  mode: RequestRun["mode"],
): RequestRepairCandidate[] {
  if (!step || !issue) return [];
  const candidates: RequestRepairCandidate[] = [];
  const statusChecks =
    step.checks?.filter((check) => check.kind === "status") ?? [];
  const expected =
    statusChecks.length === 1 && /^2\d\d$/.test(statusChecks[0].expected)
      ? Number(statusChecks[0].expected)
      : undefined;
  if (expected && issue.httpStatus && issue.httpStatus !== expected) {
    if (mode === "mock" && step.mock?.status === issue.httpStatus)
      candidates.push({
        id: "mock-status-to-check",
        title: "Ajustar estado simulado",
        summary: `Respuesta simulada: HTTP ${issue.httpStatus} → ${expected}`,
        patch: { mock: { ...step.mock, status: expected } },
      });
    if (mode === "live" && issue.httpStatus >= 200 && issue.httpStatus < 300)
      candidates.push({
        id: "check-status-to-observed",
        title: "Ajustar prueba de estado",
        summary: `Validación HTTP: ${expected} → ${issue.httpStatus}`,
        patch: {
          checks: step.checks?.map((check) =>
            check.kind === "status"
              ? { ...check, expected: String(issue.httpStatus) }
              : check,
          ),
        },
      });
  }

  if (step.outputs?.length) {
    const normalized = step.outputs.map(({ key, path }) => ({
      key: key.trim(),
      path: path.trim(),
    }));
    const valid = normalized.every(({ key, path }) => key && path);
    const unique = normalized.filter(
      ({ key, path }, index) =>
        normalized.findIndex(
          (mapping) => mapping.key === key && mapping.path === path,
        ) === index,
    );
    if (
      valid &&
      (unique.length !== step.outputs.length ||
        normalized.some(
          ({ key, path }, index) =>
            key !== step.outputs?.[index].key ||
            path !== step.outputs?.[index].path,
        ))
    )
      candidates.push({
        id: "normalize-output-mappings",
        title: "Ajustar asignaciones de salida",
        summary: "Quitar espacios de los nombres y rutas y eliminar duplicados",
        patch: { outputs: unique },
      });
  }

  const url = step.url ?? "";
  const body = step.body ?? "";
  const headersIn = step.headers ?? {};
  const normalizedUrl = normalizePlaceholders(url);
  const normalizedBody = normalizePlaceholders(body);
  const normalizedHeaders = Object.fromEntries(
    Object.entries(headersIn).map(([key, value]) => [
      key,
      normalizePlaceholders(value),
    ]),
  );
  if (
    normalizedUrl !== url ||
    normalizedBody !== body ||
    Object.entries(normalizedHeaders).some(
      ([key, value]) => value !== headersIn[key],
    )
  )
    candidates.push({
      id: "normalize-parameters",
      title: "Ajustar referencias a variables",
      summary: "Quitar espacios dentro de referencias {{variable}}",
      patch: {
        url: normalizedUrl,
        body: normalizedBody,
        headers: normalizedHeaders,
      },
    });

  if (step.bodyType === "json" && typeof step.body === "string") {
    const repaired = safeJsonRepair(step.body);
    if (repaired !== undefined)
      candidates.push({
        id: "repair-json-trailing-commas",
        title: "Reparar JSON",
        summary: "Eliminar comas finales antes de cerrar objetos o listas",
        patch: { body: repaired },
      });
  }

  if (
    (step.auth || step.oauth) &&
    Object.keys(headersIn).some((key) => key.toLowerCase() === "authorization")
  ) {
    const headers = Object.fromEntries(
      Object.entries(headersIn).filter(
        ([key]) => key.toLowerCase() !== "authorization",
      ),
    );
    candidates.push({
      id: "remove-conflicting-auth-header",
      title: "Quitar encabezado de autenticación duplicado",
      summary:
        "Conservar la autenticación configurada y quitar Authorization manual",
      patch: { headers },
    });
  }
  return candidates;
}
