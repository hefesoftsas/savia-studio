import { withRequestTimeout } from "@/api/request-timeout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMessages } from "@/i18n/core";
import { publicFormsMessages } from "@/i18n/locales/public-forms";
import { useEffect, useId, useRef, useState } from "react";
import { z } from "zod";

const comparisonCode = z.object({
  code: z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt: z.string().datetime(),
});
const MAX_TIMER_DELAY_MS = 2_147_483_647;

type IssuedCode = {
  endpoint: string;
  submissionId: string;
  code: string;
  expiresAt: number;
};
type Notice = "failed" | "copied" | "copyFailed" | "expired" | null;

/** A code is issued only after the visitor explicitly chooses to share. */
export function PublicMcpComparison({
  endpoint,
  submissionId,
}: {
  endpoint: string;
  submissionId: string;
}) {
  const t = useMessages(publicFormsMessages);
  const labelId = useId();
  const inputId = useId();
  const request = useRef<AbortController | null>(null);
  const lifecycle = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const [issued, setIssued] = useState<IssuedCode | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  useEffect(() => {
    const clear = () => {
      lifecycle.current++;
      request.current?.abort();
      request.current = null;
      if (input.current) input.current.value = "";
      setIssued(null);
      setPending(false);
      setNotice(null);
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) clear();
    };
    setIssued(null);
    setPending(false);
    setNotice(null);
    // Clear secrets before a page enters the back-forward cache.
    window.addEventListener("pagehide", clear);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("pagehide", clear);
      window.removeEventListener("pageshow", restore);
      lifecycle.current++;
      request.current?.abort();
      request.current = null;
    };
  }, [endpoint, submissionId]);

  useEffect(() => {
    if (!issued) return;
    let timer: number | undefined;
    const checkExpiry = () => {
      window.clearTimeout(timer);
      const remaining = issued.expiresAt - Date.now();
      if (remaining <= 0) {
        lifecycle.current++;
        setIssued(null);
        setNotice("expired");
      } else {
        timer = window.setTimeout(
          checkExpiry,
          Math.min(remaining, MAX_TIMER_DELAY_MS),
        );
      }
    };
    checkExpiry();
    document.addEventListener("visibilitychange", checkExpiry);
    window.addEventListener("focus", checkExpiry);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", checkExpiry);
      window.removeEventListener("focus", checkExpiry);
    };
  }, [issued]);

  const current =
    issued?.endpoint === endpoint &&
    issued.submissionId === submissionId &&
    issued.expiresAt > Date.now()
      ? issued
      : null;

  async function generate() {
    if (request.current) return;
    lifecycle.current++;
    const controller = new AbortController();
    request.current = controller;
    setIssued(null);
    setNotice(null);
    setPending(true);
    try {
      const result = await withRequestTimeout(
        async (signal) => {
          const response = await fetch(`${endpoint}/mcp-comparison`, {
            method: "POST",
            signal,
            credentials: "omit",
            cache: "no-store",
            referrerPolicy: "no-referrer",
            redirect: "error",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ submissionId, consent: true }),
          });
          if (!response.ok) throw new Error("Comparison code unavailable");
          return comparisonCode.parse(await response.json());
        },
        undefined,
        controller.signal,
      );
      if (request.current !== controller || controller.signal.aborted) return;
      const expiresAt = Date.parse(result.expiresAt);
      if (!Number.isFinite(expiresAt) || expiresAt <= Date.now())
        throw new Error("Comparison code expired");
      setIssued({ endpoint, submissionId, code: result.code, expiresAt });
    } catch {
      if (request.current === controller && !controller.signal.aborted)
        setNotice("failed");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(false);
      }
    }
  }

  async function copy() {
    if (!current || current.expiresAt <= Date.now()) {
      setIssued(null);
      setNotice("expired");
      return;
    }
    const generation = lifecycle.current;
    try {
      if (!navigator.clipboard?.writeText)
        throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(current.code);
      if (generation === lifecycle.current) {
        if (current.expiresAt <= Date.now()) {
          setIssued(null);
          setNotice("expired");
        } else setNotice("copied");
      }
    } catch {
      if (generation === lifecycle.current) {
        if (current.expiresAt <= Date.now()) {
          setIssued(null);
          setNotice("expired");
        } else {
          setNotice("copyFailed");
          input.current?.focus();
          input.current?.select();
        }
      }
    }
  }

  return (
    <section className="public-mcp-comparison" aria-labelledby={labelId}>
      <h2 id={labelId}>{t("Comparar con tu asistente de chat")}</h2>
      <p>
        {t(
          "Al generar un código, autorizas a tu asistente a consultar solo el proveedor, el producto, la moneda y el precio de estas cotizaciones cuando pegues el código en el chat.",
        )}
      </p>
      <p>
        {t(
          "El código es temporal. Cópialo y pégalo en el chat para comparar las cotizaciones.",
        )}
      </p>
      {current ? (
        <>
          <label htmlFor={inputId}>{t("Código de comparación")}</label>
          <Input
            ref={input}
            id={inputId}
            value={current.code}
            readOnly
            autoComplete="off"
            spellCheck={false}
            onFocus={(event) => event.currentTarget.select()}
            onClick={(event) => event.currentTarget.select()}
          />
          <Button type="button" variant="outline" onClick={() => void copy()}>
            {t("Copiar código")}
          </Button>
        </>
      ) : (
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => void generate()}
        >
          {pending
            ? t("Generando código…")
            : t("Generar código de comparación")}
        </Button>
      )}
      {notice && (
        <p
          role={
            notice === "failed" || notice === "copyFailed" ? "alert" : "status"
          }
        >
          {notice === "failed"
            ? t("No se pudo generar el código. Inténtalo de nuevo.")
            : notice === "copied"
              ? t("Código copiado.")
              : notice === "copyFailed"
                ? t(
                    "No se pudo copiar. Selecciona el código y cópialo manualmente.",
                  )
                : t("El código venció. Genera uno nuevo para continuar.")}
        </p>
      )}
    </section>
  );
}
