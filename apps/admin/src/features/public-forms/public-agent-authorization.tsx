import { retryDeadline } from "@/api/retry-after";
import { withRequestTimeout } from "@/api/request-timeout";
import { Button } from "@/components/ui/button";
import { intlLocale, useAppLocale, useMessages } from "@/i18n/core";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  submissionReceiptSchema,
  type PublicSubmissionController,
  type PublicSubmissionValues,
} from "./public-form-submission";
import {
  publicAgentAuthorizationSchema,
  publicAgentPrivateStatusSchema,
  publicAgentStatusSchema,
  type PublicAgentAuthorization,
  type PublicAgentStatus,
} from "./public-agent-contract";
import { publicAgentMessages } from "./public-agent-messages";
import {
  parseTrialPrivateStatus,
  trialAgentStatusSchema,
  trialQuoteResultSchema,
} from "./public-quote-trial-contract";
import { trialMessages } from "./public-quote-trial-messages";
import "./public-agent-authorization.css";

type AuthorizationRequest = {
  authorizationCode: string;
  token: string;
  submissionId: string;
  values: PublicSubmissionValues;
  consent: true;
};

async function post(endpoint: string, body: unknown, signal: AbortSignal) {
  return withRequestTimeout(
    async (requestSignal) => {
      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: requestSignal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return {
        ok: response.ok,
        status: response.status,
        retryAt: retryDeadline(response),
        data: response.ok ? await response.json() : undefined,
      };
    },
    30_000,
    signal,
  );
}

/** Holds a single authorization request in memory until its outcome is known. */
export function usePublicAgentAuthorization(
  endpoint: string,
  setSubmissionRetryAt: PublicSubmissionController["setSubmissionRetryAt"],
  previewTrial = false,
) {
  const request = useRef<AuthorizationRequest | null>(null);
  const privateSubmission = useRef<string | null>(null);
  const active = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const [authorization, setAuthorization] =
    useState<PublicAgentAuthorization | null>(null);
  const [receipt, setReceipt] =
    useState<PublicSubmissionController["receipt"]>();
  const [status, setStatus] = useState<PublicAgentStatus>({ state: "ready" });
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [notice, setNotice] = useState<
    "requestFailed" | "rejected" | "statusFailed" | null
  >(null);

  const clear = useCallback(() => {
    generation.current++;
    active.current?.abort();
    active.current = null;
    request.current = null;
    privateSubmission.current = null;
    setAuthorization(null);
    setReceipt(undefined);
    setStatus({ state: "ready" });
    setPending(false);
    setUncertain(false);
    setNotice(null);
  }, []);

  useEffect(() => {
    clear();
    const hide = () => clear();
    window.addEventListener("pagehide", hide);
    return () => {
      window.removeEventListener("pagehide", hide);
      generation.current++;
      active.current?.abort();
      active.current = null;
      request.current = null;
      privateSubmission.current = null;
    };
  }, [clear, endpoint]);

  async function authorize(values: PublicSubmissionValues, token: string) {
    if (active.current || authorization || (!token && !request.current)) return;
    const replay = request.current !== null;
    if (!request.current) {
      try {
        const bytes = crypto.getRandomValues(new Uint8Array(32));
        const authorizationCode = Array.from(bytes, (byte) =>
          byte.toString(16).padStart(2, "0"),
        ).join("");
        request.current = {
          authorizationCode,
          token,
          submissionId: crypto.randomUUID(),
          values,
          consent: true,
        };
      } catch {
        setNotice("rejected");
        return;
      }
    }
    const body = request.current;
    const controller = new AbortController();
    const current = generation.current;
    active.current = controller;
    setPending(true);
    setNotice(null);
    try {
      const response = await post(
        `${endpoint}/agent/authorize`,
        body,
        controller.signal,
      );
      if (generation.current !== current) return;
      if ([400, 403, 404, 409, 410, 422, 429].includes(response.status)) {
        if (response.status === 429) {
          setSubmissionRetryAt(response.retryAt ?? Date.now() + 60_000);
          // A rate limit can run before replay detection. The original
          // reservation may already exist, so reuse its proof and code.
          if (replay) return;
        } else setNotice("rejected");
        request.current = null;
        setUncertain(false);
        return "rejected" as const;
      }
      if (!response.ok) throw new Error("Authorization unavailable");
      const parsed = publicAgentAuthorizationSchema.safeParse(response.data);
      if (
        !parsed.success ||
        parsed.data.authorizationCode !== body.authorizationCode
      )
        throw new Error("Invalid authorization");
      if (generation.current !== current) return;
      request.current = null;
      privateSubmission.current = body.submissionId;
      setAuthorization(parsed.data);
      setStatus({ state: "ready" });
      setUncertain(false);
      return "authorized" as const;
    } catch {
      if (generation.current === current) {
        setUncertain(true);
        setNotice("requestFailed");
      }
    } finally {
      if (generation.current === current) {
        active.current = null;
        setPending(false);
      }
    }
  }

  async function checkOrCancel(cancel: boolean, viewReceipt = false) {
    if (
      !authorization ||
      active.current ||
      (viewReceipt && status.state !== "complete") ||
      (cancel && status.state !== "ready")
    )
      return;
    const controller = new AbortController();
    const current = generation.current;
    active.current = controller;
    setPending(true);
    setNotice(null);
    try {
      const recover = async (): Promise<PublicAgentStatus> => {
        const id = privateSubmission.current;
        if (!id) throw new Error("Private receipt unavailable");
        const data = await withRequestTimeout(
          async (signal) => {
            const response = await fetch(
              `${endpoint}/status/${encodeURIComponent(id)}`,
              {
                credentials: "omit",
                cache: "no-store",
                redirect: "error",
                referrerPolicy: "no-referrer",
                signal,
              },
            );
            if (!response.ok) throw new Error("Private receipt unavailable");
            return response.json() as Promise<unknown>;
          },
          30_000,
          controller.signal,
        );
        if (viewReceipt) {
          // Read the full result with the private submission ID, never with the agent code.
          if (
            !data ||
            typeof data !== "object" ||
            !("state" in data) ||
            data.state !== "complete" ||
            !("receipt" in data)
          )
            throw new Error("Missing private receipt");
          const result = submissionReceiptSchema.parse(data.receipt);
          if (previewTrial) trialQuoteResultSchema.parse(result.result);
          if (generation.current === current) setReceipt(result);
          return status;
        }
        if (previewTrial) {
          const trial = parseTrialPrivateStatus(data);
          if (trial.state === "failed") return { state: "failed" };
          if (trial.state === "ready") return { state: "ready" };
          if (trial.state === "complete" && trial.receipt)
            return {
              state: "complete",
              prices: trial.receipt.result.quotes.map((quote) => ({
                provider: quote.provider,
                product: quote.product,
                premium: quote.premiumTotal,
                currency: quote.currency,
              })),
              unavailable: trial.receipt.result.unavailable,
            };
          if (
            trial.state === "pending" ||
            (trial.state === undefined && trial.items)
          )
            return { state: "processing" };
          throw new Error("Invalid trial receipt");
        }
        const parsed = publicAgentPrivateStatusSchema.safeParse(data);
        if (!parsed.success) throw new Error("Invalid private receipt");
        const { state, receipt, items } = parsed.data;
        if (state === "failed") return { state: "failed" };
        if (state === "ready") return { state: "ready" };
        if (state === "complete" && receipt)
          return {
            state: "complete",
            prices: receipt.result.quotes.map((quote) => ({
              provider: (quote.insurer ?? quote.provider)!,
              product: quote.product,
              premium: quote.premiumTotal,
              currency: quote.currency,
            })),
            unavailable: receipt.result.unavailable,
          };
        if (state === "pending" || (state === undefined && items))
          return { state: "processing" };
        throw new Error("Invalid private receipt");
      };
      if (viewReceipt || Date.now() >= Date.parse(authorization.expiresAt)) {
        const recovered = await recover();
        if (generation.current === current) setStatus(recovered);
        return;
      }
      const response = await post(
        `${endpoint}/agent/${cancel ? "cancel" : "status"}`,
        { authorizationCode: authorization.authorizationCode },
        controller.signal,
      );
      if (
        !response.ok &&
        (response.status === 404 || response.status === 410)
      ) {
        const recovered = await recover();
        if (generation.current === current) setStatus(recovered);
        return;
      }
      if (!response.ok) throw new Error("Status unavailable");
      const parsed = previewTrial
        ? trialAgentStatusSchema.safeParse(response.data)
        : publicAgentStatusSchema.safeParse(response.data);
      if (!parsed.success || (cancel && parsed.data.state !== "cancelled"))
        throw new Error("Invalid status");
      if (generation.current === current) setStatus(parsed.data);
    } catch {
      if (generation.current === current) setNotice("statusFailed");
    } finally {
      if (generation.current === current) {
        active.current = null;
        setPending(false);
      }
    }
  }

  return {
    authorization,
    receipt,
    status,
    pending,
    uncertain,
    notice,
    authorize,
    checkOrCancel,
    clear,
    locked: pending || uncertain || Boolean(authorization),
  };
}

export function PublicAgentAuthorizationPanel({
  authorization,
  status,
  pending,
  notice,
  onCheck,
  onViewReceipt,
  onCancel,
  onBack,
  previewTrial = false,
}: {
  authorization: PublicAgentAuthorization;
  status: PublicAgentStatus;
  pending: boolean;
  notice: "requestFailed" | "rejected" | "statusFailed" | null;
  onCheck(): void;
  onViewReceipt(): void;
  onCancel(): void;
  onBack(): void;
  previewTrial?: boolean;
}) {
  const t = useMessages(publicAgentMessages);
  const trialText = useMessages(trialMessages);
  const locale = useAppLocale();
  const id = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const instruction = useRef<HTMLTextAreaElement>(null);
  const [now, setNow] = useState(Date.now);
  const [copyNotice, setCopyNotice] = useState<"copied" | "copyFailed" | null>(
    null,
  );
  const expiry = Date.parse(authorization.expiresAt);
  const expired = now >= expiry;
  const confirmed = notice !== "statusFailed" && !pending;
  const canCopy = status.state === "ready" && !expired && confirmed;
  const canReturn =
    confirmed && (status.state === "cancelled" || status.state === "failed");
  const copyText = [
    previewTrial ? trialText("request") : t("requestText"),
    `${t("service")}: ${authorization.agentUrl}`,
    `${t("mcp")}: ${authorization.agentMcpUrl}`,
    `request_authorized_quote({"authorizationCode":"${authorization.authorizationCode}","consent":true})`,
    "get_quote_status(authorizationCode)",
  ].join("\n");

  // Move focus before paint so a late effect cannot steal the selection
  // from a customer who has already started copying the instruction.
  useLayoutEffect(() => {
    title.current?.focus();
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    const refresh = () => setNow(Date.now());
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  // Returning from a chat on mobile only reads status. A focus event must
  // never be interpreted as consent or initiate a provider request. Attach
  // before paint so an immediate switch to the assistant is observed.
  useLayoutEffect(() => {
    if (
      pending ||
      !confirmed ||
      !["ready", "processing"].includes(status.state)
    )
      return;
    const checkAfterReturn = () => {
      if (document.visibilityState === "visible") onCheck();
    };
    document.addEventListener("visibilitychange", checkAfterReturn);
    return () =>
      document.removeEventListener("visibilitychange", checkAfterReturn);
  }, [pending, confirmed, status.state, onCheck]);

  async function copy() {
    if (!canCopy || Date.now() >= expiry) return;
    try {
      if (!navigator.clipboard?.writeText)
        throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(copyText);
      setCopyNotice("copied");
    } catch {
      setCopyNotice("copyFailed");
      instruction.current?.focus();
      instruction.current?.select();
    }
  }

  return (
    <section className="public-agent-panel" aria-labelledby={id}>
      <h2 id={id} ref={title} tabIndex={-1}>
        {t("title")}
      </h2>
      {previewTrial && <p>{trialText("handoff")}</p>}
      <p role="status" aria-live="polite">
        {expired && status.state === "ready" ? t("expired") : t(status.state)}
      </p>
      {canCopy && (
        <>
          <p>{t("instructions")}</p>
          <label htmlFor={`${id}-instruction`}>{t("instructionLabel")}</label>
          <textarea
            ref={instruction}
            id={`${id}-instruction`}
            value={copyText}
            readOnly
            rows={6}
            spellCheck={false}
            autoComplete="off"
          />
          <Button type="button" onClick={() => void copy()}>
            {t("copy")}
          </Button>
          <p>
            {t("expires", {
              time: new Intl.DateTimeFormat(intlLocale(locale), {
                dateStyle: "medium",
                timeStyle: "short",
              }).format(expiry),
            })}
          </p>
        </>
      )}
      {canCopy && copyNotice && <p role="status">{t(copyNotice)}</p>}
      {notice && <p role="alert">{t(notice)}</p>}
      {status.state === "complete" && (
        <>
          {previewTrial && <p>{trialText("resultNotice")}</p>}
          {!!status.prices?.length && (
            <ul className="public-agent-prices">
              {status.prices.map((price, index) => (
                <li key={`${price.provider}-${price.product}-${index}`}>
                  <span>
                    {price.product.startsWith(`${price.provider} · `)
                      ? price.product
                      : `${price.provider} · ${price.product}`}
                  </span>
                  <strong>
                    {new Intl.NumberFormat(intlLocale(locale), {
                      style: "currency",
                      currency: price.currency,
                      maximumFractionDigits: 0,
                    }).format(price.premium)}
                  </strong>
                </li>
              ))}
            </ul>
          )}
          {!!status.unavailable && (
            <p>{t("unavailable", { count: status.unavailable })}</p>
          )}
        </>
      )}
      <div className="public-agent-actions">
        {status.state === "complete" ? (
          <Button type="button" disabled={pending} onClick={onViewReceipt}>
            {t("viewReceipt")}
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={onCheck}
          >
            {t("refresh")}
          </Button>
        )}
        {status.state === "ready" && !expired && confirmed && (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={onCancel}
          >
            {t("cancel")}
          </Button>
        )}
        {canReturn && (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={onBack}
          >
            {t("back")}
          </Button>
        )}
      </div>
    </section>
  );
}
