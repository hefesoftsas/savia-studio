import { useId, useState } from "react";
import { useAppLocale } from "@/i18n/core";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Copy, ExternalLink, ShieldCheck } from "lucide-react";
import { quotePublicationMessages as messages } from "./quote-publication-messages";
import "./quote-publication.css";

type Message = keyof typeof messages;

function useQuoteText() {
  const locale = useAppLocale();
  const index = locale === "en" ? 1 : locale === "pt" ? 2 : 0;
  return (key: Message) => messages[key][index];
}

export type QuotePublicationOptions = {
  publicTitle: string;
  returnResult: boolean;
  agentEnabled: boolean;
  discoverable: boolean;
};

export const initialQuotePublication: QuotePublicationOptions = {
  publicTitle: "",
  returnResult: false,
  agentEnabled: false,
  discoverable: false,
};

/** Keep subordinate choices off when their prerequisite is removed. */
export function updateQuotePublication(
  current: QuotePublicationOptions,
  patch: Partial<QuotePublicationOptions>,
): QuotePublicationOptions {
  const next = { ...current, ...patch };
  if (!next.returnResult) next.agentEnabled = false;
  if (!next.agentEnabled) next.discoverable = false;
  return next;
}

type QuoteTitleError =
  "titleRequired" | "titleWhitespace" | "titleLength" | "titleCharacters";

export function quotePublicTitleError(
  options: Pick<QuotePublicationOptions, "publicTitle" | "discoverable">,
): QuoteTitleError | undefined {
  const title = options.publicTitle.trim();
  // Check the original input too, so formatting characters cannot be hidden
  // by trimming before the value is sent to the server.
  if (/[\p{Cc}\p{Cf}<>]/u.test(options.publicTitle)) return "titleCharacters";
  if (!title) {
    if (options.discoverable) return "titleRequired";
    if (options.publicTitle.length) return "titleWhitespace";
    return undefined;
  }
  if (title.length > 80) return "titleLength";
  return undefined;
}

export function quotePublicationValid(options: QuotePublicationOptions) {
  return (
    !quotePublicTitleError(options) &&
    (!options.agentEnabled || options.returnResult) &&
    (!options.discoverable || options.agentEnabled)
  );
}

/** Omit new default fields so older hosts can still publish ordinary quotes. */
export function quotePublicationPayload(options: QuotePublicationOptions) {
  const publicTitle = options.publicTitle.trim();
  return {
    returnResult: options.returnResult,
    ...(publicTitle ? { publicTitle } : {}),
    ...(options.returnResult && options.agentEnabled
      ? { agentEnabled: true }
      : {}),
    ...(options.returnResult &&
    options.agentEnabled &&
    options.discoverable &&
    publicTitle
      ? { discoverable: true }
      : {}),
  };
}

export function QuotePublicationOptionsPanel({
  value,
  onChange,
  disabled,
}: {
  value: QuotePublicationOptions;
  onChange: (value: QuotePublicationOptions) => void;
  disabled?: boolean;
}) {
  const t = useQuoteText();
  const id = useId();
  const titleError = quotePublicTitleError(value);
  const patch = (next: Partial<QuotePublicationOptions>) =>
    onChange(updateQuotePublication(value, next));

  return (
    <fieldset
      className="quote-publication-options rounded-xl border border-border/80 bg-muted/20 p-4"
      disabled={disabled}
      data-savia-tour-title={t("guideTitle")}
      data-savia-tour={t("guide")}
      data-savia-tour-order="2"
    >
      <legend className="px-1 text-sm font-semibold">{t("access")}</legend>
      <label className="grid min-w-0 gap-1.5 text-sm font-medium">
        <span>{t("title")}</span>
        <Input
          value={value.publicTitle}
          required={value.discoverable}
          disabled={disabled}
          onChange={(event) => patch({ publicTitle: event.target.value })}
          aria-invalid={!!titleError}
          aria-describedby={`${id}-title-hint${titleError ? ` ${id}-title-error` : ""}`}
        />
        <span
          id={`${id}-title-hint`}
          className="text-xs font-normal text-muted-foreground"
        >
          {t("titleHint")}
        </span>
        {titleError && (
          <span
            id={`${id}-title-error`}
            role="alert"
            className="text-sm font-normal text-destructive"
          >
            {t(titleError)}
          </span>
        )}
      </label>
      <label className="quote-publication-choice text-sm">
        <Checkbox
          checked={value.returnResult}
          disabled={disabled}
          onCheckedChange={(checked) =>
            patch({ returnResult: checked === true })
          }
        />
        <span>{t("result")}</span>
      </label>
      <div className="grid gap-1 border-t border-border/70 pt-2">
        <label
          className="quote-publication-choice text-sm"
          aria-disabled={!value.returnResult}
        >
          <Checkbox
            checked={value.agentEnabled}
            disabled={disabled || !value.returnResult}
            onCheckedChange={(checked) =>
              patch({ agentEnabled: checked === true })
            }
          />
          <span className="grid gap-1">
            <span className="font-medium">{t("agent")}</span>
            <span className="text-xs text-muted-foreground">
              {value.returnResult ? t("agentHint") : t("accessHint")}
            </span>
          </span>
        </label>
        {value.agentEnabled && (
          <label className="quote-publication-choice rounded-lg border border-amber-500/35 bg-amber-500/5 px-3 text-sm">
            <Checkbox
              checked={value.discoverable}
              disabled={disabled}
              onCheckedChange={(checked) =>
                patch({ discoverable: checked === true })
              }
            />
            <span className="grid gap-1">
              <span className="font-medium">{t("directory")}</span>
              <span className="text-xs text-muted-foreground">
                {t("directoryHint")}
              </span>
            </span>
          </label>
        )}
      </div>
    </fieldset>
  );
}

export type QuotePublicationLink = {
  title?: string | null;
  agentEnabled?: boolean | null;
  discoverable?: boolean | null;
  agentUrl?: string | null;
  agentMcpUrl?: string | null;
  directoryUrl?: string | null;
};

/** Only accept transport URLs that can safely be opened or copied. */
export function safePublicationUrl(value?: string | null): string {
  if (!value) return "";
  try {
    const url = new URL(value);
    const localhost = ["localhost", "127.0.0.1", "[::1]"].includes(
      url.hostname,
    );
    if (
      (url.protocol !== "https:" && !(url.protocol === "http:" && localhost)) ||
      url.username ||
      url.password ||
      url.hash
    )
      return "";
    return url.href;
  } catch {
    return "";
  }
}

export function QuotePublicationSharing({
  link,
  customerUrl,
  unavailable,
}: {
  link: QuotePublicationLink;
  customerUrl: string;
  unavailable: boolean;
}) {
  const t = useQuoteText();
  const [notice, setNotice] = useState<"copied" | "copyError" | null>(null);
  const customer = safePublicationUrl(customerUrl);
  const agentUrl = customer ? new URL(customer) : null;
  agentUrl?.searchParams.set("agent", "1");
  const resources: Array<[Message, string]> = link.agentEnabled
    ? [
        ["agentLink", agentUrl?.href ?? ""],
        ["descriptor", safePublicationUrl(link.agentUrl)],
        ["mcp", safePublicationUrl(link.agentMcpUrl)],
        ...(link.discoverable
          ? [
              ["directoryLink", safePublicationUrl(link.directoryUrl)] as [
                Message,
                string,
              ],
            ]
          : []),
      ]
    : [];

  async function copyUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setNotice("copied");
    } catch {
      setNotice("copyError");
    }
  }

  return (
    <div className="quote-publication-sharing border-t border-border/70 pt-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 rounded-md bg-muted px-2 py-1">
          <ShieldCheck size={14} aria-hidden="true" />
          {link.agentEnabled ? t("assisted") : t("disabled")}
        </span>
        {link.agentEnabled && (
          <span className="rounded-md bg-muted px-2 py-1">
            {link.discoverable ? t("listed") : t("unlisted")}
          </span>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t("customerHint")}</p>
      {!unavailable &&
        resources
          .filter(([, url]) => !!url)
          .map(([key, url]) => (
            <div className="grid min-w-0 gap-1" key={key}>
              <span className="text-xs font-medium">{t(key)}</span>
              <div className="quote-publication-url">
                <Input
                  aria-label={t(key)}
                  value={url}
                  readOnly
                  onFocus={(event) => event.currentTarget.select()}
                />
                <Button
                  type="button"
                  variant="outline"
                  className="quote-publication-action gap-2"
                  aria-label={`${t("copy")} · ${t(key)}`}
                  onClick={() => void copyUrl(url)}
                >
                  <Copy size={16} aria-hidden="true" /> {t("copy")}
                </Button>
              </div>
              {key === "directoryLink" && (
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 w-fit items-center gap-2 text-sm text-primary underline"
                >
                  <ExternalLink size={16} aria-hidden="true" /> {t("open")} ·{" "}
                  {t(key)}
                </a>
              )}
            </div>
          ))}
      {notice && (
        <p
          role={notice === "copyError" ? "alert" : "status"}
          className="text-sm"
        >
          {t(notice)}
        </p>
      )}
    </div>
  );
}
