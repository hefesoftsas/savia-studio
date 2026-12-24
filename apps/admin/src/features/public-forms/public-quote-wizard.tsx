import { withRequestTimeout } from "@/api/request-timeout";
import { retryDeadline } from "@/api/retry-after";
import { useMessages } from "@/i18n/core";
import { publicFormsMessages } from "@/i18n/locales/public-forms";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  usePublicFormSubmission,
  type PublicSubmissionValues,
} from "./public-form-submission";
import {
  PublicComparison,
  PublicReceiptResult,
  hasShareablePublicQuote,
  parseStatusItems,
  type PublicComparisonItem,
} from "./public-comparison";
import type { PublicFormDefinition } from "./public-form-page";
import { PublicChoice } from "./public-choice";
import { PublicMcpComparison } from "./public-mcp-comparison";
import { isPublicAgentUrl } from "./public-agent-contract";
import {
  PublicAgentAuthorizationPanel,
  usePublicAgentAuthorization,
} from "./public-agent-authorization";
import { PublicQuoteGuide, visitorGuide } from "./public-quote-guide";
import { publicAgentMessages } from "./public-agent-messages";
import "./public-quote-wizard.css";

export type PublicQuoteFormProps = {
  definition: PublicFormDefinition;
  endpoint: string;
};

const STATUS_RATE_LIMIT_RETRY_MS = 15_000;
const MAX_TIMER_DELAY_MS = 2_147_483_647;

function isSafeQuoteLogo(value: string | undefined): value is string {
  return (
    typeof value === "string" &&
    value.length <= 720_000 &&
    /^data:image\/(png|jpeg|webp);base64,/.test(value)
  );
}

function QuoteLogo({ src, alt }: { src: string | undefined; alt: string }) {
  if (!isSafeQuoteLogo(src)) return null;
  return (
    <img
      src={src}
      alt={alt}
      className="public-form-logo"
      loading="lazy"
      decoding="async"
    />
  );
}

type QuoteField = PublicFormDefinition["fields"][number];

const APPLICANT_STEP_NAMES = new Set([
  "applicant_documentType",
  "applicant_documentNumber",
  "applicant_firstName",
  "applicant_surname",
  "applicant_secondSurname",
  "applicant_gender",
  "applicant_birthDate",
]);

const CONTACT_STEP_NAMES = new Set([
  "applicant_city",
  "applicant_address",
  "applicant_phone",
  "applicant_email",
]);

type FieldErrors = Record<string, string>;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Client mirror of the server quote validation so the wizard names the exact
 * failing field instead of showing the generic submission error. The server
 * remains the final validator.
 */
function validateWizardFields(
  fields: QuoteField[],
  values: Record<string, string | boolean>,
  t: (key: "Revisa el campo %{field}.", params: { field: string }) => string,
  now: Date = new Date(),
): FieldErrors {
  const errors: FieldErrors = {};
  const fail = (field: QuoteField) => {
    errors[field.name] = t("Revisa el campo %{field}.", {
      field: field.label,
    });
  };
  for (const field of fields) {
    const raw = values[field.name];
    if (field.type === "boolean") {
      if (field.required && raw !== "true" && raw !== "false") fail(field);
      continue;
    }
    if (raw === undefined || raw === "") {
      if (field.required) fail(field);
      continue;
    }
    if (field.type === "number") {
      const n = Number(raw);
      if (
        !Number.isFinite(n) ||
        (CURRENCY_FIELDS.has(field.name) && !/^\d+$/.test(String(raw)))
      ) {
        fail(field);
        continue;
      }
      if (field.name === "vehicle_productionYear") {
        const year = n;
        if (
          !Number.isInteger(year) ||
          year < 1900 ||
          year > now.getFullYear() + 1
        )
          fail(field);
      } else if (field.name === "vehicle_declaredValue") {
        if (n <= 0 || Math.abs(n) > 1e12) fail(field);
      } else if (field.name === "vehicle_accessoriesValue") {
        if (n < 0 || Math.abs(n) > 1e12) fail(field);
      }
      continue;
    }
    const text = String(raw);
    if (text.length > 200) {
      fail(field);
      continue;
    }
    if (
      field.type === "select" &&
      field.options &&
      !field.options.some((option) => option.value === text)
    ) {
      fail(field);
      continue;
    }
    if (field.type === "email" && !EMAIL_PATTERN.test(text)) fail(field);
    if (field.name === "applicant_birthDate") {
      const age = ageOf(text, now);
      if (age === null || age <= 15) fail(field);
    }
  }
  return errors;
}

function stepsFor(
  fields: QuoteField[],
  titles: { vehicle: string; applicant: string; contact: string },
) {
  const vehicle = fields.filter((f) => f.name.startsWith("vehicle_"));
  const applicant = fields.filter((f) => APPLICANT_STEP_NAMES.has(f.name));
  const contact = fields.filter((f) => CONTACT_STEP_NAMES.has(f.name));
  // Future definition fields outside the known sets stay visible in the
  // final step instead of failing validation invisibly.
  const known = new Set(
    [...vehicle, ...applicant, ...contact].map((f) => f.name),
  );
  const extra = fields.filter((f) => !known.has(f.name));
  return [
    {
      id: "vehicle",
      title: titles.vehicle,
      fields: vehicle,
    },
    {
      id: "applicant",
      title: titles.applicant,
      fields: applicant,
    },
    {
      id: "contact",
      title: titles.contact,
      fields: [...contact, ...extra],
    },
  ];
}

type CityMatch = { code: string; city: string; department: string };

const CITY_FIELDS = new Set(["vehicle_circulationCity", "applicant_city"]);

const CURRENCY_FIELDS = new Set([
  "vehicle_accessoriesValue",
  "vehicle_declaredValue",
]);

function formatCurrency(raw: string): string {
  return /^\d+$/.test(raw) ? raw.replace(/\B(?=(\d{3})+(?!\d))/g, ".") : raw;
}

function normalizeCurrencyEdit(
  raw: string,
  previous: string,
  event: InputEvent,
) {
  const value = raw.trim();
  const editedGrouping =
    /^\d{4,}$/.test(previous) &&
    (event.inputType?.startsWith("delete") ||
      (event.inputType === "insertText" && /^\d+$/.test(event.data ?? "")));
  if (
    /^\d{1,3}(?:\.\d{3})+$/.test(value) ||
    (editedGrouping && /^[\d.]+$/.test(value))
  )
    return value.replaceAll(".", "");
  return value;
}

/**
 * DANE city autocomplete over public reference data. Selecting a suggestion
 * stores the city code; free text is still accepted and validated server-side.
 */
function CityAutocomplete({
  field,
  value,
  selectedCity,
  endpoint,
  onChange,
  error,
  disabled,
}: {
  field: QuoteField;
  value: string;
  selectedCity?: CityMatch;
  endpoint: string;
  onChange: (value: string, match?: CityMatch) => void;
  error?: string;
  disabled?: boolean;
}) {
  const t = useMessages(publicFormsMessages);
  const [suggestions, setSuggestions] = useState<CityMatch[]>([]);
  const [highlighted, setHighlighted] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [noResults, setNoResults] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const activeSearch = useRef<AbortController | undefined>(undefined);
  const cancelSearch = useCallback(() => {
    window.clearTimeout(timer.current);
    activeSearch.current?.abort();
  }, []);
  useEffect(() => cancelSearch, [cancelSearch]);
  // A stale dropdown must never linger over the waiting state or receipt:
  // the whole step is disabled while quoting.
  useEffect(() => {
    if (!disabled) return;
    cancelSearch();
    setSuggestions([]);
    setHighlighted(-1);
    setLoading(false);
    setNoResults(false);
  }, [disabled, cancelSearch]);
  const open = !disabled && suggestions.length > 0;
  const listId = `quote-${field.name}-cities`;
  const highlightedId =
    open && highlighted >= 0 ? `${listId}-${highlighted}` : undefined;

  useEffect(() => {
    if (highlightedId)
      document
        .getElementById(highlightedId)
        ?.scrollIntoView?.({ block: "nearest" });
  }, [highlightedId]);

  function clearSearch() {
    cancelSearch();
    setSuggestions([]);
    setHighlighted(-1);
    setLoading(false);
    setNoResults(false);
  }

  function selectCity(match?: CityMatch) {
    onChange(match?.code ?? "", match);
    clearSearch();
    input.current?.focus();
  }

  function search(next: string) {
    onChange(next);
    clearSearch();
    // A digit-only value is already a city code: keep it verbatim instead of
    // searching it as a name fragment.
    const query = next.trim();
    if (query.length < 2 || /^\d+$/.test(query)) return;
    const request = new AbortController();
    activeSearch.current = request;
    timer.current = window.setTimeout(async () => {
      setLoading(true);
      try {
        const data = await withRequestTimeout(
          async (signal) => {
            const response = await fetch(
              `${endpoint}/cities?search=${encodeURIComponent(query)}`,
              { credentials: "omit", cache: "no-store", signal },
            );
            if (response.ok)
              return (await response.json()) as { matches?: unknown };
          },
          5000,
          request.signal,
        );
        if (data && !request.signal.aborted) {
          const matches = Array.isArray(data.matches)
            ? (data.matches as Record<string, unknown>[])
                .filter(
                  (match) =>
                    typeof match.code === "string" &&
                    typeof match.city === "string" &&
                    match.code &&
                    match.city,
                )
                .slice(0, 20)
                .map((match) => ({
                  code: String(match.code),
                  city: String(match.city),
                  department:
                    typeof match.department === "string"
                      ? String(match.department)
                      : "",
                }))
            : [];
          setSuggestions(matches);
          setNoResults(
            Array.isArray(data.matches) && data.matches.length === 0,
          );
        }
      } catch {
        // City codes stay manual when the reference lookup is unreachable.
      } finally {
        if (!request.signal.aborted) setLoading(false);
      }
    }, 300);
  }

  return (
    <div
      className="public-quote-city"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) clearSearch();
      }}
    >
      <Input
        ref={input}
        id={`quote-${field.name}`}
        name={field.name}
        type="text"
        required={field.required}
        autoComplete="off"
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={
          error
            ? `quote-${field.name}-error`
            : selectedCity
              ? `quote-${field.name}-selection`
              : undefined
        }
        onChange={(e) => search(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") {
            clearSearch();
            return;
          }
          if (!open || loading) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const last = suggestions.length - 1;
            setHighlighted((current) =>
              e.key === "ArrowDown"
                ? Math.min(current + 1, last)
                : current < 0
                  ? last
                  : Math.max(current - 1, 0),
            );
          } else if (e.key === "Enter") {
            e.preventDefault();
            selectCity(suggestions[Math.max(highlighted, 0)]);
          }
        }}
        role="combobox"
        aria-activedescendant={highlightedId}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-autocomplete="list"
        placeholder={t("Escribe una ciudad")}
      />
      {value && (
        <button
          type="button"
          className="public-quote-city-clear"
          aria-label={t("Limpiar ciudad seleccionada")}
          title={t("Limpiar")}
          onClick={() => selectCity()}
        >
          <span aria-hidden="true">×</span>
        </button>
      )}
      {selectedCity && (
        <p
          id={`quote-${field.name}-selection`}
          role="status"
          className="public-form-help"
        >
          {selectedCity.city}
          {selectedCity.department && ` · ${selectedCity.department}`}
        </p>
      )}
      {error && (
        <p
          id={`quote-${field.name}-error`}
          role="alert"
          className="public-quote-field-error"
        >
          {error}
        </p>
      )}
      {loading && (
        <p role="status" className="public-form-help">
          {t("Consultando…")}
        </p>
      )}
      {open && !loading && (
        <ul
          id={listId}
          role="listbox"
          aria-label={t("Ciudades sugeridas")}
          className="public-quote-suggestions"
        >
          {suggestions.map((suggestion, index) => (
            <li key={suggestion.code} role="presentation">
              <button
                id={`${listId}-${index}`}
                type="button"
                role="option"
                aria-selected={index === highlighted}
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => selectCity(suggestion)}
              >
                <span>
                  {suggestion.city}
                  {suggestion.department && ` (${suggestion.department})`}
                </span>
                <span className="public-quote-suggestion-code">
                  {suggestion.code}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {noResults && !disabled && !loading && (
        <p role="status" className="public-form-help">
          {t("No se encontraron ciudades.")}
        </p>
      )}
    </div>
  );
}

const AGE_PRESETS = [20, 25, 30, 35, 45, 55, 65];

function ageOf(birth: string, now: Date = new Date()): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birth)) return null;
  const date = new Date(birth);
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== birth
  )
    return null;
  // The date-only birth string is parsed as UTC; read its civil date intact.
  let age = now.getFullYear() - date.getUTCFullYear();
  const month = now.getMonth() - date.getUTCMonth();
  if (month < 0 || (month === 0 && now.getDate() < date.getUTCDate())) age--;
  return age >= 0 ? age : null;
}

function birthDateFromAge(age: number, now: Date = new Date()): string {
  const beforeJune15 =
    now.getMonth() < 5 || (now.getMonth() === 5 && now.getDate() < 15);
  const birthYear = now.getFullYear() - age - Number(beforeJune15);
  return `${birthYear}-06-15`;
}

/**
 * Age quick presets mirroring the embedded quote wizard: picking a chip
 * fills the birth date instead of typing it.
 */
function BirthAgeChips({
  value,
  onPick,
}: {
  value: string;
  onPick: (isoDate: string) => void;
}) {
  const t = useMessages(publicFormsMessages);
  const age = ageOf(value);
  const label = t("Edad:");
  return (
    <div className="public-quote-age">
      <p className="public-quote-age-label">
        {label}{" "}
        <strong>
          {age !== null ? t("%{p0} años", { p0: age }) : t("Seleccionar")}
        </strong>
      </p>
      <div className="public-quote-age-chips" role="group" aria-label={label}>
        {AGE_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            className="public-quote-age-chip"
            data-selected={age === preset}
            aria-pressed={age === preset}
            onClick={() => onPick(birthDateFromAge(preset))}
          >
            {preset}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Public-only quote wizard: no PluginApi, no private collections, no history. */
export function PublicQuoteForm({
  definition,
  endpoint,
}: PublicQuoteFormProps) {
  const t = useMessages(publicFormsMessages);
  const agentText = useMessages(publicAgentMessages);
  const guideText = useMessages(visitorGuide);
  const controller = usePublicFormSubmission({ definition, endpoint });
  const agent = usePublicAgentAuthorization(
    endpoint,
    controller.setSubmissionRetryAt,
  );
  const agentAvailable =
    definition.agentEnabled === true &&
    isPublicAgentUrl(definition.agentUrl) &&
    isPublicAgentUrl(definition.agentMcpUrl);
  const [agentMode, setAgentMode] = useState(false);
  const [agentConsent, setAgentConsent] = useState(false);
  const receipt = agent.receipt ?? controller.receipt;
  const requirements = definition.fields.flatMap((field) =>
    field.required && field.type === "select" && field.options?.length === 1
      ? [
          {
            name: field.name,
            label: field.label,
            value: field.options[0].label,
          },
        ]
      : [],
  );

  const {
    formRef,
    captchaElementRef,
    captcha,
    captchaError,
    retryVerification,
    error,
    pending,
    retryBlocked,
    uncertain,
    duplicate,
    failed,
  } = controller;

  const products =
    definition.presentation?.renderer === "provider-quote-wizard"
      ? definition.presentation.products
      : [];
  const heading =
    definition.presentation?.entry === "direct"
      ? t("Cotizador")
      : t("Cotizador por pasos");
  const eyebrow = t("COTIZACIONES");
  const publicTitle = definition.title.trim();
  const displayTitle =
    publicTitle && !["Cotizador por pasos", "Cotizador"].includes(publicTitle)
      ? publicTitle
      : heading;

  const steps = stepsFor(definition.fields, {
    vehicle: t("Vehículo"),
    applicant: t("Solicitante y conductor"),
    contact: t("Contacto y cotización"),
  });
  const [step, setStep] = useState(0);
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  // Keep the city name across steps without adding it to the submitted data.
  const [selectedCities, setSelectedCities] = useState<
    Record<string, CityMatch | undefined>
  >({});
  const [parseError, setParseError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [elapsed, setElapsed] = useState(0);
  const [progress, setProgress] = useState<PublicComparisonItem[] | null>(null);
  const statusCooldown = useRef<{ submissionId: string; until: number } | null>(
    null,
  );
  const lastStep = step === steps.length - 1;
  const stepList = useRef<HTMLOListElement>(null);
  const focusStep = useRef(false);
  useEffect(() => {
    if (!focusStep.current) return;
    focusStep.current = false;
    const current = stepList.current?.querySelector<HTMLElement>(
      '[aria-current="step"]',
    );
    current?.focus({ preventScroll: true });
    stepList.current?.scrollIntoView?.({ block: "start" });
  }, [step]);

  useEffect(() => {
    if (!agentAvailable) return;
    const clearOnHide = () => {
      setAgentMode(false);
      setAgentConsent(false);
      setValues({});
      setFieldErrors({});
      setStep(0);
    };
    window.addEventListener("pagehide", clearOnHide);
    return () => window.removeEventListener("pagehide", clearOnHide);
  }, [agentAvailable]);

  useEffect(() => {
    if (!controller.pending || !lastStep) return;
    setElapsed(0);
    const timer = window.setInterval(() => {
      setElapsed((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [controller.pending, lastStep]);

  // Read progress while submitting and briefly after an uncertain response.
  useEffect(() => {
    if (
      (!controller.pending && !controller.uncertain && !controller.receipt) ||
      !lastStep ||
      !controller.submissionId
    )
      return;
    if (controller.receipt?.result !== undefined) return;
    const submissionId = controller.submissionId;
    let stopped = false;
    let inFlight = false;
    let retryTimer: number | undefined;
    let remainingRetries = 5;
    const request = new AbortController();
    const cooldownRemaining = () => {
      const cooldown = statusCooldown.current;
      return cooldown?.submissionId === submissionId
        ? Math.max(0, cooldown.until - Date.now())
        : 0;
    };
    const schedule = (delay: number) => {
      window.clearTimeout(retryTimer);
      retryTimer = window.setTimeout(
        refreshVisible,
        Math.min(Math.max(delay, cooldownRemaining()), MAX_TIMER_DELAY_MS),
      );
    };
    const load = async () => {
      if (inFlight || stopped) return;
      window.clearTimeout(retryTimer);
      inFlight = true;
      let shouldRetry = false;
      try {
        const status = await withRequestTimeout(
          async (signal) => {
            const response = await fetch(
              `${endpoint}/status/${encodeURIComponent(submissionId)}`,
              { credentials: "omit", cache: "no-store", signal },
            );
            if (!response.ok)
              return {
                ok: false as const,
                status: response.status,
                retryAt: retryDeadline(response),
              };
            const data = (await response.json()) as {
              items?: unknown;
              state?: string;
              receipt?: unknown;
            };
            return { ok: true as const, data };
          },
          5000,
          request.signal,
        );
        if (stopped) return;
        if (!status.ok) {
          if (status.status === 429) {
            statusCooldown.current = {
              submissionId,
              until: status.retryAt ?? Date.now() + STATUS_RATE_LIMIT_RETRY_MS,
            };
          }
          shouldRetry =
            status.status === 408 ||
            status.status === 429 ||
            status.status >= 500 ||
            ((controller.pending || controller.uncertain) &&
              status.status === 404);
          return;
        }
        const { data } = status;
        if (data.state === "failed") {
          controller.failFromStatus(submissionId);
          return;
        }
        if (Array.isArray(data.items))
          setProgress(parseStatusItems(data.items));
        if (data.state === "complete" && !controller.receipt) {
          controller.completeFromStatus(submissionId, data.receipt);
        }
        shouldRetry = data.state !== "complete";
      } catch {
        shouldRetry = true;
      } finally {
        inFlight = false;
        if (!stopped && shouldRetry) {
          if (controller.pending) {
            schedule(5000);
          } else if (controller.uncertain && remainingRetries > 0) {
            remainingRetries -= 1;
            schedule(2000);
          }
        }
      }
    };
    const refreshVisible = () => {
      if (document.visibilityState === "hidden" || !navigator.onLine) return;
      if (cooldownRemaining() > 0) schedule(0);
      else void load();
    };
    if (controller.pending) schedule(5000);
    else refreshVisible();
    window.addEventListener("focus", refreshVisible);
    window.addEventListener("online", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      stopped = true;
      window.clearTimeout(retryTimer);
      request.abort();
      window.removeEventListener("focus", refreshVisible);
      window.removeEventListener("online", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [
    controller.pending,
    controller.uncertain,
    controller.receipt,
    controller.submissionId,
    endpoint,
    lastStep,
  ]);
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupFields, setLookupFields] = useState<string[]>([]);

  function focusFirstError(errors: FieldErrors, fields: QuoteField[]) {
    const first = fields.find((field) => errors[field.name]);
    if (first) document.getElementById(`quote-${first.name}`)?.focus();
  }

  function clearFieldError(name: string) {
    setFieldErrors((prev) => {
      if (!prev[name]) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  }
  const [lookupNotice, setLookupNotice] = useState("");
  const lastAttemptedPlate = useRef("");
  const editedDuringLookup = useRef(new Set<string>());

  function update(name: string, value: string | boolean) {
    if (lookingUp) editedDuringLookup.current.add(name);
    setValues((prev) => ({ ...prev, [name]: value }));
    clearFieldError(name);
    // A manually edited field is no longer considered autofilled.
    setLookupFields((prev) =>
      prev.includes(name) ? prev.filter((field) => field !== name) : prev,
    );
  }

  function updatePlate(value: string) {
    const upper = value.toUpperCase();
    // Changing the plate invalidates previously autofilled vehicle data,
    // mirroring the embedded quote wizard.
    setValues((prev) => {
      const next: Record<string, string | boolean> = {
        ...prev,
        vehicle_plate: upper,
      };
      for (const name of lookupFields) delete next[name];
      return next;
    });
    setLookupFields([]);
    setLookupNotice("");
    lastAttemptedPlate.current = "";
    clearFieldError("vehicle_plate");
  }

  async function lookupPlate() {
    const rawPlate = String(values["vehicle_plate"] ?? "")
      .trim()
      .toUpperCase();
    if (!rawPlate || lookingUp) return;
    // Mirror the server plate format so a typo names the field instead of
    // showing the generic lookup failure.
    if (!/^[A-Z0-9]{3,10}$/.test(rawPlate)) {
      const label =
        definition.fields.find((f) => f.name === "vehicle_plate")?.label ??
        "Placa";
      const message = t("Revisa el campo %{field}.", { field: label });
      setFieldErrors((prev) => ({ ...prev, vehicle_plate: message }));
      document.getElementById("quote-vehicle_plate")?.focus();
      return;
    }
    lastAttemptedPlate.current = rawPlate;
    editedDuringLookup.current.clear();
    setLookingUp(true);
    setLookupNotice("");
    try {
      const result = await withRequestTimeout(async (signal) => {
        const response = await fetch(`${endpoint}/vehicle-lookup`, {
          method: "POST",
          signal,
          credentials: "omit",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ plate: rawPlate }),
        });
        if (!response.ok)
          return { ok: false as const, status: response.status };
        const data = (await response.json()) as {
          plate?: unknown;
          referenceCode?: unknown;
          productionYear?: unknown;
          declaredValue?: unknown;
          accessoriesValue?: unknown;
        };
        return { ok: true as const, data };
      }, 10_000);
      if (!result.ok) {
        setLookupNotice(
          result.status === 404
            ? t("No se encontraron datos para esa placa.")
            : t("No se pudo consultar la placa."),
        );
        return;
      }
      const { data } = result;
      if (data.plate !== rawPlate) {
        setLookupNotice(t("No se encontraron datos para esa placa."));
        return;
      }
      const fields: Array<[string, unknown]> = [
        ["vehicle_referenceCode", data.referenceCode],
        ["vehicle_productionYear", data.productionYear],
        ["vehicle_declaredValue", data.declaredValue],
        ["vehicle_accessoriesValue", data.accessoriesValue],
      ];
      const autofill: Record<string, string> = {};
      for (const [name, value] of fields) {
        const text = String(value ?? "").trim();
        if (
          text &&
          !editedDuringLookup.current.has(name) &&
          (lookupFields.includes(name) || !String(values[name] ?? "").trim())
        )
          autofill[name] = text;
      }
      setValues((prev) => ({ ...prev, vehicle_plate: rawPlate, ...autofill }));
      setLookupFields((prev) => [
        ...new Set([...prev, ...Object.keys(autofill)]),
      ]);
    } catch {
      setLookupNotice(t("No se pudo consultar la placa."));
    } finally {
      setLookingUp(false);
    }
  }

  function autoLookupPlate() {
    const plate = String(values["vehicle_plate"] ?? "")
      .trim()
      .toUpperCase();
    if (
      plate &&
      plate.length >= 3 &&
      plate !== lastAttemptedPlate.current &&
      !lookingUp
    ) {
      void lookupPlate();
    }
  }

  function lookupPlateOnEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" && String(values["vehicle_plate"] ?? "")) {
      event.preventDefault();
      void lookupPlate();
    }
  }

  /** Example placeholders mirroring the embedded quote wizard. */
  function placeholderFor(field: QuoteField): string | undefined {
    switch (field.name) {
      case "vehicle_referenceCode":
        return t("Ej. 123456");
      case "vehicle_productionYear":
        return t("Ej. 2024");
      case "applicant_documentNumber":
        return t("Ej. 12345678");
      case "applicant_firstName":
        return t("Ej. Ana");
      case "applicant_surname":
        return t("Ej. Pérez");
      case "applicant_secondSurname":
        return t("Opcional");
      case "applicant_address":
        return t("Ej. Calle 1 # 2-3");
      case "applicant_phone":
        return t("Ej. 3001234567");
      case "applicant_email":
        return t("ejemplo@correo.com");
      default:
        return undefined;
    }
  }

  function goNext() {
    if (!formRef.current?.reportValidity()) return;
    const current = steps[step] ?? steps[0];
    const errors = validateWizardFields(current.fields, values, t);
    if (Object.keys(errors).length) {
      setFieldErrors((prev) => ({ ...prev, ...errors }));
      focusFirstError(errors, current.fields);
      return;
    }
    setParseError("");
    focusStep.current = true;
    setStep((s) => Math.min(s + 1, steps.length - 1));
  }

  function goPrev() {
    if (pending || agent.locked) return;
    setParseError("");
    focusStep.current = true;
    setStep((s) => Math.max(s - 1, 0));
  }

  function handleStartNew() {
    agent.clear();
    setAgentMode(false);
    setAgentConsent(false);
    setStep(0);
    setValues({});
    setSelectedCities({});
    setParseError("");
    setProgress(null);
    setFieldErrors({});
    setLookingUp(false);
    setLookupFields([]);
    setLookupNotice("");
    lastAttemptedPlate.current = "";
    controller.startNew();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || lookingUp || agent.pending) return;
    if (!lastStep) {
      goNext();
      return;
    }
    if (retryBlocked || !formRef.current?.reportValidity()) return;
    const errors = validateWizardFields(definition.fields, values, t);
    if (Object.keys(errors).length) {
      setFieldErrors((prev) => ({ ...prev, ...errors }));
      const firstStep = steps.findIndex((s) =>
        s.fields.some((field) => errors[field.name]),
      );
      if (firstStep >= 0) setStep(firstStep);
      focusFirstError(errors, definition.fields);
      return;
    }
    const submitValues: PublicSubmissionValues = {};
    for (const field of definition.fields) {
      const raw = values[field.name];
      if (field.type === "boolean") {
        if (field.required) {
          if (raw === "true") submitValues[field.name] = true;
          else if (raw === "false") submitValues[field.name] = false;
          // Required empty is blocked by reportValidity; omit otherwise.
        } else {
          submitValues[field.name] = Boolean(raw);
        }
      } else if (raw === undefined || raw === "") {
        continue;
      } else if (field.type === "number") {
        const n = Number(raw);
        if (!Number.isFinite(n)) {
          setParseError(t("Revisa el campo %{field}.", { field: field.label }));
          return;
        }
        submitValues[field.name] = n;
      } else {
        if (
          field.type === "select" &&
          field.options &&
          !field.options.some((o) => o.value === String(raw))
        ) {
          setParseError(t("Revisa el campo %{field}.", { field: field.label }));
          return;
        }
        submitValues[field.name] = String(raw);
      }
    }
    if (
      typeof submitValues["vehicle_plate"] === "string" &&
      submitValues["vehicle_plate"]
    ) {
      submitValues["vehicle_plate"] = String(
        submitValues["vehicle_plate"],
      ).toUpperCase();
    }
    setParseError("");
    if (agentAvailable && agentMode) {
      if (!agentConsent || (!captcha && !agent.uncertain)) return;
      const result = await agent.authorize(submitValues, captcha);
      if (result === "rejected") {
        setAgentConsent(false);
        retryVerification();
      }
      return;
    }
    await controller.submit(submitValues);
  }

  const visibleError = parseError || error;
  const current = steps[step] ?? steps[0];

  if (agent.authorization && !agent.receipt) {
    return (
      <PublicAgentAuthorizationPanel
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
          setAgentConsent(false);
          retryVerification();
        }}
      />
    );
  }

  if (receipt) {
    const finishedProgress = progress?.filter(
      (item) => item.status !== "pending",
    );
    return (
      <section
        aria-labelledby="public-quote-success"
        className="public-quote-notice"
      >
        <QuoteLogo src={definition.logoImage} alt={definition.title} />
        <p className="public-quote-eyebrow">{eyebrow}</p>
        <h1 id="public-quote-success">{t("Solicitud recibida")}</h1>
        <p>
          {t(
            "Conserva esta referencia para consultar con quien compartió el formulario.",
          )}
        </p>
        <p className="public-form-reference">{receipt.reference}</p>
        {receipt.result !== undefined ? (
          <PublicReceiptResult result={receipt.result} />
        ) : finishedProgress?.length ? (
          <PublicComparison items={finishedProgress} />
        ) : null}
        {definition.mcpComparison === true &&
          controller.submissionId &&
          hasShareablePublicQuote(receipt.result) && (
            <PublicMcpComparison
              key={controller.submissionId}
              endpoint={endpoint}
              submissionId={controller.submissionId}
            />
          )}
        <div className="public-quote-notice-actions">
          <Button
            type="button"
            variant="outline"
            onClick={() => window.print()}
          >
            {t("Descargar PDF")}
          </Button>
          <Button type="button" variant="outline" onClick={handleStartNew}>
            {t("Iniciar otro envío")}
          </Button>
        </div>
      </section>
    );
  }

  if (failed) {
    return (
      <section className="public-quote-notice" role="status">
        <QuoteLogo src={definition.logoImage} alt={definition.title} />
        <p className="public-quote-eyebrow">{eyebrow}</p>
        <h2>{t("Cotización no completada")}</h2>
        <p>
          {t(
            "Contacta a quien compartió el enlace antes de volver a enviar la solicitud.",
          )}
        </p>
      </section>
    );
  }

  if (duplicate) {
    return (
      <section className="public-quote-notice" role="status">
        <QuoteLogo src={definition.logoImage} alt={definition.title} />
        <p className="public-quote-eyebrow">{eyebrow}</p>
        <h2>{t("Envío registrado")}</h2>
        <p>
          {t(
            "Este envío ya fue recibido o está en proceso. No lo vuelvas a enviar.",
          )}
        </p>
        <p>
          {t(
            "Si necesitas confirmar el resultado, contacta a quien compartió el enlace.",
          )}
        </p>
        <Button type="button" variant="outline" onClick={handleStartNew}>
          {t("Iniciar otro envío")}
        </Button>
      </section>
    );
  }

  return (
    <section className="public-quote" aria-label={displayTitle}>
      <div className="public-quote-shell">
        <header className="public-quote-heading">
          <QuoteLogo src={definition.logoImage} alt={definition.title} />
          <p className="public-quote-eyebrow">{eyebrow}</p>
          <h1 className="public-quote-title">{displayTitle}</h1>
          <div className="public-quote-heading-actions">
            <p className="public-quote-products">
              {products.length === 1
                ? t("%{count} producto", { count: products.length })
                : t("%{count} productos", { count: products.length })}
            </p>
            <PublicQuoteGuide />
          </div>
        </header>
        <ol className="public-quote-steps" ref={stepList}>
          {steps.map((s, index) => (
            <li
              key={s.id}
              tabIndex={index === step ? -1 : undefined}
              aria-current={index === step ? "step" : undefined}
              data-active={index === step}
              data-done={index < step}
            >
              <span
                className="public-quote-step-index"
                data-total={steps.length}
                aria-label={`${index + 1} / ${steps.length}`}
              >
                {index + 1}
              </span>
              <span>{s.title}</span>
            </li>
          ))}
        </ol>

        <form
          ref={formRef}
          onSubmit={handleSubmit}
          className="public-quote-form"
          aria-busy={pending || agent.pending}
        >
          <p className="public-form-help">
            {t("Los campos marcados con * son obligatorios.")}
          </p>
          {step === 0 && requirements.length > 0 && (
            <aside
              className="public-quote-requirements"
              aria-label={agentText("eligibility")}
              data-savia-tour-title={agentText("eligibility")}
              data-savia-tour={agentText("alternative")}
            >
              <strong>{agentText("eligibility")}</strong>
              <dl>
                {requirements.map(({ name, label, value }) => (
                  <div key={name}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              <p>{agentText("alternative")}</p>
            </aside>
          )}
          {agentAvailable && step === 0 && (
            <div
              className="public-agent-choice"
              data-savia-tour-title={guideText("choiceTitle")}
              data-savia-tour={guideText("choice")}
            >
              {new URLSearchParams(window.location.search).get("agent") ===
                "1" && <p>{agentText("invitation")}</p>}
              <label>
                <input
                  type="checkbox"
                  checked={agentMode}
                  disabled={pending || uncertain || agent.locked}
                  onChange={(event) => {
                    setAgentMode(event.target.checked);
                    setAgentConsent(false);
                  }}
                />
                <span>{agentText("option")}</span>
              </label>
              {agentMode && (
                <p className="public-form-help">{agentText("guide")}</p>
              )}
            </div>
          )}
          <fieldset disabled={pending || uncertain || agent.locked}>
            <div
              className="public-quote-grid"
              data-savia-tour-title={current.title}
              data-savia-tour={guideText(
                step === 0 ? "vehicle" : lastStep ? "contact" : "applicant",
              )}
            >
              {current.fields.map((field) => {
                const error = fieldErrors[field.name];
                const errorId = `quote-${field.name}-error`;
                const invalidProps = {
                  "aria-invalid": error ? true : undefined,
                  "aria-describedby": error ? errorId : undefined,
                } as const;
                return (
                  <div
                    className={
                      field.type === "boolean" && !field.required
                        ? "public-form-field public-form-field--checkbox"
                        : "public-form-field"
                    }
                    key={field.name}
                  >
                    <label htmlFor={`quote-${field.name}`}>
                      {field.label}
                      {field.required ? " *" : ""}
                      {lookupFields.includes(field.name) && (
                        <span className="public-quote-synced">
                          {t("✓ Autocompletado")}
                        </span>
                      )}
                    </label>
                    {field.name === "vehicle_plate" &&
                    definition.vehicleLookupEnabled !== false ? (
                      <div className="public-quote-plate">
                        <Input
                          id={`quote-${field.name}`}
                          name={field.name}
                          type="text"
                          required={field.required}
                          autoComplete="off"
                          value={String(values[field.name] ?? "")}
                          placeholder={t("Ej. TESTCAR")}
                          disabled={lookingUp}
                          {...invalidProps}
                          onChange={(e) => updatePlate(e.target.value)}
                          onBlur={autoLookupPlate}
                          onKeyDown={lookupPlateOnEnter}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          aria-busy={lookingUp}
                          disabled={
                            lookingUp ||
                            !String(values[field.name] ?? "").trim()
                          }
                          onClick={() => void lookupPlate()}
                          className="public-quote-plate-button"
                        >
                          {lookingUp ? (
                            <span
                              aria-hidden="true"
                              className="public-quote-spinner"
                            />
                          ) : (
                            <svg
                              aria-hidden="true"
                              fill="none"
                              height="15"
                              stroke="currentColor"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeWidth="2.2"
                              viewBox="0 0 24 24"
                              width="15"
                            >
                              <circle cx="11" cy="11" r="8" />
                              <line x1="21" x2="16.65" y1="21" y2="16.65" />
                            </svg>
                          )}
                          <span aria-live="polite">
                            {lookingUp
                              ? t("Consultando…")
                              : t("Consultar placa")}
                          </span>
                        </Button>
                      </div>
                    ) : CITY_FIELDS.has(field.name) ? (
                      <CityAutocomplete
                        field={field}
                        value={String(values[field.name] ?? "")}
                        selectedCity={selectedCities[field.name]}
                        endpoint={endpoint}
                        onChange={(next, match) => {
                          setSelectedCities((current) =>
                            current[field.name] === match
                              ? current
                              : { ...current, [field.name]: match },
                          );
                          update(field.name, next);
                        }}
                        error={error}
                        disabled={pending || uncertain}
                      />
                    ) : field.type === "number" &&
                      CURRENCY_FIELDS.has(field.name) ? (
                      <div className="public-quote-currency">
                        <span aria-hidden="true">$</span>
                        <Input
                          id={`quote-${field.name}`}
                          name={field.name}
                          type="text"
                          inputMode="numeric"
                          required={field.required}
                          autoComplete="off"
                          value={formatCurrency(
                            String(values[field.name] ?? ""),
                          )}
                          placeholder={
                            field.name === "vehicle_accessoriesValue"
                              ? "0"
                              : t("Ej. 50000000")
                          }
                          {...invalidProps}
                          onChange={(e) =>
                            update(
                              field.name,
                              normalizeCurrencyEdit(
                                e.target.value,
                                String(values[field.name] ?? ""),
                                e.nativeEvent as InputEvent,
                              ),
                            )
                          }
                        />
                      </div>
                    ) : field.type === "boolean" && field.required ? (
                      <select
                        id={`quote-${field.name}`}
                        name={field.name}
                        required
                        value={String(values[field.name] ?? "")}
                        {...invalidProps}
                        onChange={(e) => update(field.name, e.target.value)}
                      >
                        <option value="">{t("Selecciona una opción")}</option>
                        <option value="true">{t("Sí")}</option>
                        <option value="false">{t("No")}</option>
                      </select>
                    ) : field.type === "boolean" ? (
                      <input
                        id={`quote-${field.name}`}
                        name={field.name}
                        type="checkbox"
                        checked={Boolean(values[field.name])}
                        {...invalidProps}
                        onChange={(e) => update(field.name, e.target.checked)}
                      />
                    ) : field.type === "select" ? (
                      <PublicChoice
                        id={`quote-${field.name}`}
                        name={field.name}
                        required={field.required}
                        value={String(values[field.name] ?? "")}
                        {...invalidProps}
                        placeholder={t("Selecciona una opción")}
                        options={field.options}
                        onValueChange={(value) => update(field.name, value)}
                      />
                    ) : (
                      <Input
                        id={`quote-${field.name}`}
                        name={field.name}
                        type={field.type}
                        required={field.required}
                        step={field.type === "number" ? "any" : undefined}
                        autoComplete="off"
                        value={String(values[field.name] ?? "")}
                        placeholder={placeholderFor(field)}
                        {...invalidProps}
                        onChange={(e) => update(field.name, e.target.value)}
                      />
                    )}
                    {field.name === "applicant_birthDate" && (
                      <BirthAgeChips
                        value={String(values[field.name] ?? "")}
                        onPick={(iso) => update(field.name, iso)}
                      />
                    )}
                    {!CITY_FIELDS.has(field.name) && error && (
                      <p
                        id={errorId}
                        role="alert"
                        className="public-quote-field-error"
                      >
                        {error}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </fieldset>
          {step === 0 && lookupNotice && (
            <p role="status" className="public-form-help">
              {lookupNotice}
            </p>
          )}

          {/* Some widgets inject a required checkbox. Hidden controls alone
              still take part in native form validation on the earlier steps. */}
          <fieldset hidden={!lastStep} disabled={!lastStep}>
            <div
              ref={captchaElementRef}
              role="group"
              aria-label={t("Verificación de seguridad")}
            />
          </fieldset>
          {step === steps.length - 1 && captchaError && (
            <div className="grid justify-items-start gap-2">
              <p role="alert" className="public-form-error">
                {Object.hasOwn(publicFormsMessages, captchaError)
                  ? t(captchaError as keyof typeof publicFormsMessages)
                  : captchaError}
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={retryVerification}
                disabled={pending}
              >
                {t("Reintentar verificación")}
              </Button>
            </div>
          )}
          {step === steps.length - 1 && visibleError && (
            <p role="alert" className="public-form-error">
              {Object.hasOwn(publicFormsMessages, visibleError)
                ? t(visibleError as keyof typeof publicFormsMessages)
                : visibleError}
            </p>
          )}

          {lastStep && agentAvailable && agentMode && (
            <div className="public-agent-choice">
              <label>
                <input
                  type="checkbox"
                  required
                  checked={agentConsent}
                  disabled={agent.locked}
                  onChange={(event) => setAgentConsent(event.target.checked)}
                />
                <span>{agentText("consent")}</span>
              </label>
              {agent.notice && <p role="alert">{agentText(agent.notice)}</p>}
            </div>
          )}

          {lastStep && pending && (
            <div
              role="status"
              aria-live="polite"
              className="public-quote-waiting"
            >
              <div className="public-quote-waiting-head">
                <div>
                  <p>
                    <strong>{t("Cotizando con proveedores en vivo…")}</strong>
                  </p>
                  <p className="public-form-help">
                    {t(
                      "Estamos consultando los %{count} proveedores. Esto puede tardar unos minutos, no cierres ni recargues la página.",
                      { count: products.length },
                    )}
                  </p>
                  <p className="public-form-help">
                    {t("Han pasado %{count} segundos.", { count: elapsed })}
                  </p>
                </div>
              </div>
              <div aria-hidden="true" className="public-quote-progress">
                <div className="public-quote-progress-bar" />
              </div>
              {progress && progress.length > 0 ? (
                <PublicComparison items={progress} />
              ) : (
                <div aria-hidden="true" className="public-quote-skeletons">
                  {[0, 1, 2].map((skeleton) => (
                    <div key={skeleton} className="public-quote-skeleton-card">
                      <div className="public-quote-skeleton public-quote-skeleton--title" />
                      <div className="public-quote-skeleton public-quote-skeleton--price" />
                      <div className="public-quote-skeleton public-quote-skeleton--line" />
                      <div className="public-quote-skeleton public-quote-skeleton--line" />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div
            className="public-quote-actions"
            data-savia-tour-title={
              !lastStep
                ? t("Siguiente paso")
                : agentMode
                  ? agentText("authorize")
                  : t("Enviar solicitud")
            }
            data-savia-tour={guideText(
              !lastStep ? "next" : agentMode ? "authorize" : "finish",
            )}
          >
            {step > 0 && (
              <Button
                type="button"
                variant="outline"
                onClick={goPrev}
                disabled={pending || agent.locked}
              >
                {t("Anterior")}
              </Button>
            )}
            {!lastStep && (
              <Button
                type="submit"
                disabled={pending || lookingUp || agent.locked}
              >
                {t("Siguiente paso")}
              </Button>
            )}
            {lastStep && (
              <Button
                type="submit"
                disabled={
                  (!captcha && !agent.uncertain) ||
                  pending ||
                  agent.pending ||
                  retryBlocked ||
                  (agentAvailable && agentMode && !agentConsent)
                }
              >
                {agent.pending
                  ? agentText("authorizing")
                  : agent.uncertain
                    ? t("Reintentar el mismo envío")
                    : agentAvailable && agentMode
                      ? agentText("authorize")
                      : pending
                        ? t("Enviando…")
                        : uncertain
                          ? t("Reintentar el mismo envío")
                          : t("Enviar solicitud")}
              </Button>
            )}
          </div>
          {step === steps.length - 1 && !captcha && !captchaError && (
            <p className="public-form-help">
              {t("Completa la verificación de seguridad para enviar.")}
            </p>
          )}
        </form>
      </div>
    </section>
  );
}
