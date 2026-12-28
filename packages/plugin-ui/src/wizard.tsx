import type { WizardConfig } from "@savia/studio-shared/metadata";
import { usePluginMessages } from "@savia/studio-shared/plugin-locale-react";
import { useLayoutEffect, useRef, type ReactNode, type Ref } from "react";
import "./wizard.css";

export type WizardStep = WizardConfig["steps"][number];

export type WizardStepsProps = {
  steps: readonly WizardStep[];
  /** Zero-based index. The form owns validation and decides when to advance. */
  activeIndex: number;
  onStepChange: (index: number) => void;
  busy?: boolean;
  label: string;
};

/** Shared by Studio's form engine and standalone plugin wizards. */
export function WizardSteps({
  steps,
  activeIndex,
  onStepChange,
  busy,
  label,
}: WizardStepsProps) {
  if (!steps[activeIndex]) return null;
  return (
    <nav className="savia-wizard-nav" aria-label={label}>
      <ol className="wizard-steps">
        {steps.map((step, index) => {
          const complete = index < activeIndex;
          const current = index === activeIndex;
          const content = (
            <>
              <span className="wizard-step-number" aria-hidden="true">
                {complete ? (
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="m5 12 4 4L19 6" />
                  </svg>
                ) : (
                  index + 1
                )}
              </span>
              <span>{step.title}</span>
            </>
          );
          return (
            <li key={step.id}>
              {complete ? (
                <button
                  type="button"
                  className="wizard-step wizard-step-complete"
                  disabled={busy}
                  onClick={() => onStepChange(index)}
                >
                  {content}
                </button>
              ) : (
                <span
                  className={
                    current
                      ? "wizard-step wizard-step-current"
                      : "wizard-step wizard-step-upcoming"
                  }
                  aria-current={current ? "step" : undefined}
                  aria-disabled={current ? undefined : true}
                >
                  {content}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

const messages = {
  steps: ["Pasos del formulario", "Form steps", "Etapas do formulário"],
  progress: [
    "Paso %{position} de %{count}: %{title}",
    "Step %{position} of %{count}: %{title}",
    "Etapa %{position} de %{count}: %{title}",
  ],
  back: ["Anterior", "Previous", "Anterior"],
  next: ["Siguiente", "Next", "Próximo"],
} as const;

export type WizardProps = Omit<WizardStepsProps, "label"> & {
  label?: string;
  children: ReactNode;
  /** The host's explicit action, rendered only on the final step. */
  finish: ReactNode;
  nextDisabled?: boolean;
  nextButtonRef?: Ref<HTMLButtonElement>;
};

/**
 * Controlled navigation. Keep the draft in the parent and render the active
 * fields as children. This component never creates a form or submits data.
 */
export function Wizard({
  steps,
  activeIndex,
  onStepChange,
  label,
  busy,
  nextDisabled,
  nextButtonRef,
  children,
  finish,
}: WizardProps) {
  const t = usePluginMessages(messages);
  const step = steps[activeIndex];
  const panel = useRef<HTMLDivElement>(null);
  const previous = useRef(step?.id);
  useLayoutEffect(() => {
    if (step && previous.current !== step.id) panel.current?.focus();
    previous.current = step?.id;
  }, [step?.id]);
  if (!step) return null;
  return (
    <div className="savia-wizard" aria-busy={busy}>
      <WizardSteps
        steps={steps}
        activeIndex={activeIndex}
        onStepChange={onStepChange}
        busy={busy}
        label={label ?? t("steps")}
      />
      <div
        ref={panel}
        className="savia-wizard-panel"
        tabIndex={-1}
        role="group"
        aria-label={t("progress", {
          position: activeIndex + 1,
          count: steps.length,
          title: step.title,
        })}
      >
        {step.description && (
          <p className="wizard-step-description">{step.description}</p>
        )}
        {children}
      </div>
      <fieldset className="savia-wizard-actions" disabled={busy}>
        {activeIndex > 0 && (
          <button
            type="button"
            className="savia-wizard-back"
            onClick={() => onStepChange(activeIndex - 1)}
          >
            {t("back")}
          </button>
        )}
        <div className="savia-wizard-primary">
          {activeIndex === steps.length - 1 ? (
            finish
          ) : (
            <button
              type="button"
              className="savia-wizard-next"
              disabled={nextDisabled}
              ref={nextButtonRef}
              onClick={() => onStepChange(activeIndex + 1)}
            >
              {t("next")}
            </button>
          )}
        </div>
      </fieldset>
    </div>
  );
}
