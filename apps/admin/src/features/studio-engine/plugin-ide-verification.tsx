import { useId, useState } from "react";
import {
  Bot,
  Check,
  ChevronDown,
  CircleAlert,
  CircleDashed,
  RotateCcw,
} from "lucide-react";
import { useMessages } from "@/i18n/core";
import { visualMessages } from "./plugin-visual-messages";
import type { PluginIdeFixtures } from "./plugin-ide-project";

type Verification = {
  session: string;
  document: string;
  tests: NonNullable<PluginIdeFixtures["checks"]>;
  completed: number;
  state: "running" | "passed" | "failed";
  failedStep?: number;
  timedOut?: boolean;
};
export type PreviewHealth = {
  state: "loading" | "ready" | "error";
  verification?: Verification;
};

export function previewPassed(preview?: PreviewHealth | null) {
  return (
    preview?.state === "ready" &&
    (!preview.verification || preview.verification.state === "passed")
  );
}

// The rendering frame and the test frame are separate, with unrelated nonces.
// Never infer a passing test suite from a preview-ready event alone.
export function advanceVerification(
  check: Verification,
  data: unknown,
): Verification {
  if (check.state !== "running" || !data || typeof data !== "object")
    return check;
  const event = data as Record<string, unknown>;
  if (event.type !== "savia-plugin-ide" || event.session !== check.session)
    return check;
  const total = check.tests.length + 1;
  if (event.kind === "ready" && check.completed === total)
    return { ...check, state: "passed", document: "" };
  if (event.kind === "error")
    return { ...check, state: "failed", document: "" };
  if (
    event.kind !== "check" ||
    event.index !== check.completed ||
    check.completed >= total
  )
    return check;
  if (event.passed === true)
    return { ...check, completed: check.completed + 1 };
  if (event.passed !== false) return check;
  const test = check.tests[check.completed - 1];
  const step = event.step;
  return {
    ...check,
    state: "failed",
    document: "",
    ...(test &&
    typeof step === "number" &&
    Number.isInteger(step) &&
    step >= 1 &&
    step <= test.steps.length
      ? { failedStep: step }
      : {}),
  };
}

export function failedPreviewDiagnostic(
  preview: PreviewHealth,
): string | undefined {
  const check = preview.verification;
  if (preview.state === "error")
    return "The interactive preview failed to render or encountered a runtime error.";
  if (!check || check.state !== "failed") return;
  if (check.timedOut) return "The automated preview checks timed out.";
  if (check.completed === 0)
    return "The preview did not render visible content.";
  if (check.completed > check.tests.length)
    return "The preview encountered a runtime error after the interaction checks.";
  const path = "preview.json checks[" + (check.completed - 1) + "]";
  const step = check.failedStep ? ".steps[" + (check.failedStep - 1) + "]" : "";
  return (
    "Automatic preview check failed at " +
    path +
    step +
    ". Keep the assertions and fix the plugin."
  );
}

export function PluginVerification({
  preview,
  locked,
  onRun,
  onRepair,
  onGenerate,
  onOpenTests,
}: {
  preview: PreviewHealth;
  locked: boolean;
  onRun(): void;
  onRepair?: () => void;
  onGenerate?: (() => void) | null;
  onOpenTests?: () => void;
}) {
  const t = useMessages(visualMessages);
  const id = useId();
  const checks = preview.verification;
  const failed = !!failedPreviewDiagnostic(preview);
  const ok = previewPassed(preview);
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const open = expanded ?? failed;
  const names = [
    t("checkRender"),
    ...(checks?.tests.map((test) => test.name) ?? []),
  ];
  const total = names.length;
  const completed =
    preview.state === "error" ? 0 : (checks?.completed ?? (ok ? 1 : 0));
  const problem =
    failed && checks?.failedStep && completed > 0
      ? checks.tests[completed - 1]?.steps[checks.failedStep - 1]
      : undefined;
  const status = failed
    ? t("checksFailed")
    : ok
      ? t("checksReady", { passed: completed, total })
      : t("running");
  const Icon = failed ? CircleAlert : ok ? Check : CircleDashed;
  return (
    <div className="plugin-ide-verification" data-failed={failed}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setExpanded(!open)}
      >
        <Icon />
        <span aria-live="polite">
          {t("checks")} · {status}
        </span>
        <ChevronDown />
      </button>
      <div id={id} hidden={!open} className="plugin-ide-checks-panel">
        <ol>
          {names.map((name, index) => {
            const passed = index < completed;
            const broken = failed && index === completed;
            const ResultIcon = passed
              ? Check
              : broken
                ? CircleAlert
                : CircleDashed;
            return (
              <li key={index}>
                <ResultIcon />
                <span>{name}</span>
                <span>
                  {broken && checks?.failedStep
                    ? t("checkStep", { step: checks.failedStep })
                    : t(
                        passed
                          ? "checkPass"
                          : broken
                            ? "checkFail"
                            : "checkWaiting",
                      )}
                </span>
              </li>
            );
          })}
        </ol>
        {problem && (
          <p>
            {problem.action === "expectText"
              ? t("expectText", { id: problem.testId, text: problem.text })
              : problem.action === "expectRowCount"
                ? t("expectRowCount", {
                    id: problem.testId,
                    count: problem.count,
                  })
                : t(problem.action === "click" ? "clickTarget" : "fillTarget", {
                    id: problem.testId,
                  })}
          </p>
        )}
        {ok && !checks && <p>{t("renderOnly")}</p>}
        {ok && onGenerate === null && <p>{t("noTestTargets")}</p>}
        {checks?.timedOut && <p>{t("checkTimeout")}</p>}
        <div className="plugin-visual-actions">
          <button type="button" disabled={locked} onClick={onRun}>
            <RotateCcw />
            {t("checkRerun")}
          </button>
          {ok && onGenerate && (
            <button type="button" disabled={locked} onClick={onGenerate}>
              <Bot />
              {t("generateTests")}
            </button>
          )}
          {failed && onRepair && (
            <button type="button" disabled={locked} onClick={onRepair}>
              <Bot />
              {t("checkFix")}
            </button>
          )}
          {onOpenTests && (
            <button type="button" disabled={locked} onClick={onOpenTests}>
              {t("testPlan")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
