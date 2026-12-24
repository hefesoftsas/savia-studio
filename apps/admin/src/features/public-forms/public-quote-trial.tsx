import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { intlLocale, useAppLocale, useMessages } from "@/i18n/core";
import { publicFormsMessages } from "@/i18n/locales/public-forms";
import type { PublicFormDefinition } from "./public-form-page";
import { usePublicFormSubmission } from "./public-form-submission";
import {
  PublicAgentAuthorizationPanel,
  usePublicAgentAuthorization,
} from "./public-agent-authorization";
import { isPublicAgentUrl } from "./public-agent-contract";
import { PublicQuoteGuide } from "./public-quote-guide";
import { publicAgentMessages } from "./public-agent-messages";
import { trialMessages } from "./public-quote-trial-messages";
import { trialQuoteResultSchema } from "./public-quote-trial-contract";
import "./public-quote-trial.css";

const steps = [
  { name: "vehicle", options: ["compact", "suv", "electric"] },
  { name: "use", options: ["private", "work"] },
  { name: "protection", options: ["basic", "full"] },
] as const;
type StepName = (typeof steps)[number]["name"];
type Option = (typeof steps)[number]["options"][number];

function validTrialFields(definition: PublicFormDefinition) {
  return (
    definition.fields.length === steps.length &&
    steps.every((step) => {
      const field = definition.fields.find((item) => item.name === step.name);
      return (
        field?.type === "select" &&
        field.required &&
        field.options !== undefined &&
        field.options.length === step.options.length &&
        new Set(field.options.map((option) => option.value)).size ===
          field.options.length &&
        field.options.every((option) =>
          (step.options as readonly string[]).includes(option.value),
        )
      );
    })
  );
}

/** An intentionally separate, closed-choice flow for fictional public trials. */
export function PublicQuoteTrial({
  definition,
  endpoint,
}: {
  definition: PublicFormDefinition;
  endpoint: string;
}) {
  const t = useMessages(trialMessages);
  const common = useMessages(publicFormsMessages);
  const locale = useAppLocale();
  const agentText = useMessages(publicAgentMessages);
  const [step, setStep] = useState(0);
  const last = step === steps.length - 1;
  const controller = usePublicFormSubmission({
    definition,
    endpoint,
    verificationReady: last,
  });
  const agent = usePublicAgentAuthorization(
    endpoint,
    controller.setSubmissionRetryAt,
    true,
  );
  const agentAvailable =
    definition.agentEnabled === true &&
    isPublicAgentUrl(definition.agentUrl) &&
    isPublicAgentUrl(definition.agentMcpUrl);
  const [values, setValues] = useState<Partial<Record<StepName, string>>>({});
  const [agentMode, setAgentMode] = useState(false);
  const [consent, setConsent] = useState(false);
  const [choiceError, setChoiceError] = useState(false);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const moveFocus = useRef(false);
  const current = steps[step];
  const receipt = agent.receipt ?? controller.receipt;
  const result = trialQuoteResultSchema.safeParse(receipt?.result);

  useEffect(() => {
    if (moveFocus.current) {
      moveFocus.current = false;
      stepHeading.current?.focus();
    }
  }, [step]);

  useEffect(() => {
    const clear = () => {
      setValues({});
      setStep(0);
      setAgentMode(false);
      setConsent(false);
      setChoiceError(false);
    };
    window.addEventListener("pagehide", clear);
    return () => window.removeEventListener("pagehide", clear);
  }, []);

  function goTo(next: number) {
    setConsent(false);
    setChoiceError(false);
    moveFocus.current = true;
    setStep(next);
  }

  function startNew() {
    agent.clear();
    controller.startNew();
    setValues({});
    setAgentMode(false);
    setConsent(false);
    setChoiceError(false);
    goTo(0);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!values[current.name]) {
      setChoiceError(true);
      return;
    }
    if (!last) {
      goTo(step + 1);
      return;
    }
    if (
      (!controller.captcha && !agent.uncertain) ||
      controller.pending ||
      agent.pending
    )
      return;
    const complete = Object.fromEntries(
      steps.map(({ name }) => [name, values[name]]),
    ) as Record<StepName, string>;
    if (
      steps.some(
        ({ name, options }) =>
          !(options as readonly string[]).includes(complete[name]),
      )
    )
      return;
    if (agentMode && agentAvailable) {
      if (!consent) return;
      const outcome = await agent.authorize(complete, controller.captcha);
      if (outcome === "rejected") {
        setConsent(false);
        controller.retryVerification();
      }
    } else await controller.submit(complete);
  }

  const banner = (
    <header className="public-trial-heading">
      <span className="public-trial-badge">{t("badge")}</span>
      <h1>{t("title")}</h1>
      <p>{t("intro")}</p>
    </header>
  );

  if (!validTrialFields(definition)) {
    return (
      <section className="public-quote public-trial">
        {banner}
        <p role="alert">{t("invalid")}</p>
      </section>
    );
  }

  if (agent.authorization && !agent.receipt) {
    return (
      <section className="public-quote public-trial">
        {banner}
        <PublicAgentAuthorizationPanel
          previewTrial
          authorization={agent.authorization}
          status={agent.status}
          pending={agent.pending}
          notice={agent.notice}
          onCheck={() => void agent.checkOrCancel(false)}
          onViewReceipt={() => void agent.checkOrCancel(false, true)}
          onCancel={() => void agent.checkOrCancel(true)}
          onBack={() => {
            agent.clear();
            setAgentMode(false);
            setConsent(false);
            goTo(0);
          }}
        />
      </section>
    );
  }

  if (receipt) {
    return (
      <section className="public-quote public-trial">
        {banner}
        <div
          className="public-trial-card"
          role="status"
          aria-labelledby="trial-result-title"
        >
          <h2 id="trial-result-title">{t("result")}</h2>
          <p>{result.success ? t("resultNotice") : t("invalid")}</p>
          {result.success && (
            <ul className="public-trial-prices">
              {result.data.quotes.map((quote, index) => (
                <li key={`${quote.provider}-${index}`}>
                  <div>
                    <strong>{quote.provider}</strong>
                    <span>{quote.product}</span>
                  </div>
                  <strong>
                    {new Intl.NumberFormat(intlLocale(locale), {
                      style: "currency",
                      currency: quote.currency,
                      currencyDisplay: "code",
                      maximumFractionDigits: 0,
                    }).format(quote.premiumTotal)}
                  </strong>
                </li>
              ))}
            </ul>
          )}
          <Button type="button" variant="outline" onClick={startNew}>
            {t("again")}
          </Button>
        </div>
      </section>
    );
  }

  if (controller.failed || controller.duplicate) {
    return (
      <section className="public-quote public-trial">
        {banner}
        <p role="status">
          {controller.failed ? t("invalid") : common("Envío registrado")}
        </p>
        <Button type="button" variant="outline" onClick={startNew}>
          {t("again")}
        </Button>
      </section>
    );
  }

  const field = definition.fields.find((item) => item.name === current.name)!;
  return (
    <section className="public-quote public-trial">
      {banner}
      <div className="public-trial-guide">
        <PublicQuoteGuide />
      </div>
      <ol className="public-trial-steps" aria-label={t("guideTitle")}>
        {steps.map((item, index) => (
          <li
            key={item.name}
            aria-current={index === step ? "step" : undefined}
            data-done={index < step}
          >
            <span aria-hidden="true">{index + 1}</span>
            {t(item.name)}
          </li>
        ))}
      </ol>
      <form
        ref={controller.formRef}
        onSubmit={submit}
        className="public-trial-card"
        aria-busy={controller.pending || agent.pending}
      >
        <div
          data-savia-tour-title={t("guideTitle")}
          data-savia-tour={t("guide")}
        >
          <p className="public-trial-progress">
            {t("progress", { step: step + 1 })}
          </p>
          <h2 ref={stepHeading} tabIndex={-1}>
            {t(current.name)}
          </h2>
        </div>
        {agentAvailable && step === 0 && (
          <div
            className="public-agent-choice"
            data-savia-tour-title={t("agent")}
            data-savia-tour={t("agentGuide")}
          >
            {!agentMode &&
              new URLSearchParams(window.location.search).get("agent") ===
                "1" && (
                <p className="public-form-help">{agentText("invitation")}</p>
              )}
            <label>
              <input
                type="checkbox"
                checked={agentMode}
                onChange={(event) => {
                  setAgentMode(event.target.checked);
                  setConsent(false);
                }}
              />
              <span>{t("agent")}</span>
            </label>
            {agentMode && <p className="public-form-help">{t("agentGuide")}</p>}
          </div>
        )}
        <fieldset
          className="public-trial-options"
          disabled={controller.pending || controller.uncertain || agent.locked}
        >
          <legend>{t("choose")}</legend>
          {field.options?.map((option) => {
            const checked = values[current.name] === option.value;
            return (
              <label key={option.value} data-selected={checked}>
                <input
                  type="radio"
                  name={current.name}
                  value={option.value}
                  required
                  checked={checked}
                  onChange={() => {
                    setConsent(false);
                    setValues((old) => ({
                      ...old,
                      [current.name]: option.value,
                    }));
                    setChoiceError(false);
                  }}
                />
                <span>{t(option.value as Option)}</span>
              </label>
            );
          })}
        </fieldset>
        {choiceError && (
          <p role="alert" className="public-form-error">
            {t("choose")}
          </p>
        )}
        {last && (
          <fieldset className="public-trial-verification">
            <div
              ref={controller.captchaElementRef}
              aria-label={common("Verificación de seguridad")}
            />
            {!controller.captcha && !controller.captchaError && (
              <p className="public-form-help">{t("verification")}</p>
            )}
          </fieldset>
        )}
        {last && controller.captchaError && (
          <div>
            <p role="alert">
              {Object.hasOwn(publicFormsMessages, controller.captchaError)
                ? common(
                    controller.captchaError as keyof typeof publicFormsMessages,
                  )
                : controller.captchaError}
            </p>
            <Button
              type="button"
              variant="outline"
              onClick={controller.retryVerification}
            >
              {common("Reintentar verificación")}
            </Button>
          </div>
        )}
        {last && agentMode && agentAvailable && (
          <div className="public-agent-choice">
            <label>
              <input
                type="checkbox"
                required
                checked={consent}
                disabled={agent.locked || !values.protection}
                onChange={(event) => setConsent(event.target.checked)}
              />
              <span>{t("consent")}</span>
            </label>
            {agent.notice && <p role="alert">{agentText(agent.notice)}</p>}
          </div>
        )}
        {last && controller.error && (
          <p role="alert" className="public-form-error">
            {Object.hasOwn(publicFormsMessages, controller.error)
              ? common(controller.error as keyof typeof publicFormsMessages)
              : controller.error}
          </p>
        )}
        <div
          className="public-trial-actions"
          data-savia-tour-title={
            last ? (agentMode ? t("authorize") : t("submit")) : t("next")
          }
          data-savia-tour={
            last
              ? agentMode
                ? t("agentGuide")
                : t("verification")
              : t("change")
          }
        >
          {step > 0 && (
            <Button
              type="button"
              variant="outline"
              disabled={
                controller.pending || controller.uncertain || agent.locked
              }
              onClick={() => goTo(step - 1)}
            >
              {t("back")}
            </Button>
          )}
          <Button
            type="submit"
            disabled={
              controller.pending ||
              agent.pending ||
              controller.retryBlocked ||
              (last &&
                ((!controller.captcha && !agent.uncertain) ||
                  (agentMode && !consent)))
            }
          >
            {!last
              ? t("next")
              : controller.pending || agent.pending
                ? common("Enviando…")
                : agentMode
                  ? t("authorize")
                  : t("submit")}
          </Button>
        </div>
      </form>
    </section>
  );
}
