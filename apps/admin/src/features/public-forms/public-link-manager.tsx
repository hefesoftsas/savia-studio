import { useMessages, useAppLocale, intlLocale } from "@/i18n/core";
import { publicFormsMessages } from "@/i18n/locales/public-forms";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { ApiClientError } from "@/api/api-client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { useLinkExpirationClock } from "@/hooks/use-link-expiration-clock";
import { isReadAccessDenied } from "@/queries/read-state";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { PublicQuoteGuide } from "./public-quote-guide";
import { PublicLinkQr } from "./public-link-qr";
import {
  initialQuotePublication,
  QuotePublicationOptionsPanel,
  QuotePublicationSharing,
  quotePublicationPayload,
  quotePublicationValid,
} from "./quote-publication";
import { quotePublicationMessages } from "./quote-publication-messages";
import { QuoteLinkManager } from "../public-quotes/quote-link-manager";
import {
  ArrowLeft,
  Ban,
  Calendar,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Globe,
  ImagePlus,
  Link2,
  Loader2,
  QrCode,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import "./public-forms.css";

const MAX_LOGO_CHARS = 720_000;
const LOGO_PREVIEW_PATTERN = /^data:image\/(png|jpeg|webp);base64,/;

function isSafeLogoImage(value: string | undefined): value is string {
  return (
    typeof value === "string" &&
    value.length <= MAX_LOGO_CHARS &&
    LOGO_PREVIEW_PATTERN.test(value)
  );
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("invalid image"));
    image.src = url;
  });
}

/** Downscale to max 512px so the inline logo stays light for D1 + public load. */
async function fileToLogoImage(file: File): Promise<string> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type))
    throw new Error("Sube un logo PNG, JPEG o WebP.");
  if (file.size === 0 || file.size > 2 * 1024 * 1024)
    throw new Error("El logo debe pesar 2 MB o menos.");
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(objectUrl);
    const scale = Math.min(1, 512 / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No se pudo procesar el logo.");
    context.drawImage(image, 0, 0, width, height);
    const output =
      file.type === "image/png"
        ? "image/png"
        : file.type === "image/webp"
          ? "image/webp"
          : "image/jpeg";
    const dataUrl = canvas.toDataURL(output, 0.85);
    if (!isSafeLogoImage(dataUrl) || dataUrl.length > MAX_LOGO_CHARS)
      throw new Error(
        "El logo es demasiado grande. Usa una imagen más pequeña.",
      );
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const linkSchema = z.object({
  id: z.string(),
  token: z.string(),
  path: z.string(),
  url: z.string().optional(),
  kind: z.enum(["record", "quote"]),
  expiresAt: z.string().nullable().optional(),
  revokedAt: z.string().nullable().optional(),
  dailyLimit: z.number(),
  logoImage: z.string().optional(),
  shortUrl: z.string().url().optional(),
  title: z.string().nullish(),
  agentEnabled: z.boolean().nullish(),
  discoverable: z.boolean().nullish(),
  agentUrl: z.string().nullish(),
  agentMcpUrl: z.string().nullish(),
  directoryUrl: z.string().nullish(),
});
type PublicLink = z.infer<typeof linkSchema>;

type Props = {
  tenantId: number;
  objectName: string;
  kind: "record" | "quote";
  request: (path: string, init?: RequestInit) => Promise<Response>;
  screenTitle?: string;
  onBack?: () => void;
};

const listUnavailable = "No se pudieron cargar los enlaces publicados.";
const listAccessDenied =
  "No tienes permiso para administrar estos enlaces. Verifica tu sesión y tus permisos.";
type LinkListError = typeof listUnavailable | typeof listAccessDenied;

function managementError(
  status: number,
  kind: Props["kind"],
  operation?: "publish",
) {
  if (status === 503)
    return "No se pueden publicar enlaces todavía: falta configurar la verificación de seguridad. Contacta al administrador.";
  if (status === 401 || status === 403) return listAccessDenied;
  if (status === 404)
    return "Este formulario, enlace o cotizador ya no está disponible. Recarga la página e inténtalo de nuevo.";
  if (status === 409 && kind === "quote" && operation === "publish")
    return "Configura y guarda el cotizador antes de publicar el enlace.";
  if (status === 409)
    return "La configuración cambió. Recarga la página e inténtalo de nuevo.";
  if (status === 400 || status === 422)
    return "No se pudo publicar este formulario. Revisa sus campos, la vigencia y el límite de envíos.";
  if (status >= 500)
    return "El servidor no pudo completar la operación. Inténtalo más tarde.";
  return "No se pudo completar la operación. Revisa tu conexión y vuelve a intentarlo.";
}

function checkManagementResponse(
  response: Response,
  kind: Props["kind"],
  operation?: "publish",
) {
  if (!response.ok)
    throw new ApiClientError(
      response.status,
      "PUBLIC_FORM_MANAGEMENT_FAILED",
      managementError(response.status, kind, operation),
    );
}

function linkUrl(link: PublicLink) {
  const parsed = new URL(link.url ?? link.path, window.location.origin);
  return ["https:", "http:"].includes(parsed.protocol) ? parsed.href : "";
}

function setChecked(
  checked: boolean | "indeterminate",
  setter: (value: boolean) => void,
) {
  setter(checked === true);
}

/** Protected controls; the caller supplies the existing authenticated transport. */
export function PublicLinkManager({
  tenantId,
  objectName,
  kind,
  request,
  screenTitle,
  onBack,
}: Props) {
  const t = useMessages(publicFormsMessages);
  const locale = useAppLocale();
  const id = useId();
  const [links, setLinks] = useState<PublicLink[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<LinkListError>();
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState<string>();
  const [confirmed, setConfirmed] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [dailyLimit, setDailyLimit] = useState(25);
  const [expiresAt, setExpiresAt] = useState("");
  const [quotePublication, setQuotePublication] = useState(
    initialQuotePublication,
  );
  const quoteText = (key: keyof typeof quotePublicationMessages) =>
    quotePublicationMessages[key][
      locale === "en" ? 1 : locale === "pt" ? 2 : 0
    ];
  const [logoImage, setLogoImage] = useState<string | null>(null);
  const [logoError, setLogoError] = useState("");
  const [logoLoading, setLogoLoading] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [qrVisible, setQrVisible] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [shortUrls, setShortUrls] = useState<Record<string, string>>({});
  const [shorteningId, setShorteningId] = useState<string | null>(null);
  const now = useLinkExpirationClock(links);

  const canShare =
    typeof navigator !== "undefined" && typeof navigator.share === "function";

  const busy = useRef(false);
  const generation = useRef(0);

  useEffect(() => {
    setQuotePublication(initialQuotePublication);
  }, [tenantId, objectName, kind]);

  useEffect(() => {
    const current = ++generation.current;
    const controller = new AbortController();
    busy.current = false;
    setLoading(true);
    setLoadError(undefined);
    setError("");
    setLinks([]);
    setShortUrls({});
    setNotice("");
    setConfirmed(false);
    setConfirming(null);
    setPending(undefined);
    setShorteningId(null);
    void request(
      `/v1/public-forms?${new URLSearchParams({ tenantId: String(tenantId), objectName })}`,
      { signal: controller.signal },
    )
      .then(async (response) => {
        if (!response.ok)
          throw new ApiClientError(
            response.status,
            "PUBLIC_FORM_LINK_LIST_FAILED",
            "Unable to load published form links.",
          );
        const body = z
          .object({ data: z.array(linkSchema) })
          .parse(await response.json());
        if (current === generation.current) {
          setLinks(body.data.filter((link) => link.kind === kind));
          setShortUrls(
            Object.fromEntries(
              body.data
                .filter((link): link is PublicLink & { shortUrl: string } =>
                  Boolean(link.shortUrl),
                )
                .map((link) => [link.id, link.shortUrl]),
            ),
          );
        }
      })
      .catch((cause) => {
        if (current === generation.current)
          setLoadError(
            isReadAccessDenied(cause) ? listAccessDenied : listUnavailable,
          );
      })
      .finally(() => {
        if (current === generation.current) setLoading(false);
      });
    return () => {
      generation.current++;
      controller.abort();
    };
  }, [tenantId, objectName, kind, request, loadAttempt]);

  function discardLinksIfAccessDenied(cause: unknown) {
    if (!isReadAccessDenied(cause)) return false;
    generation.current++;
    busy.current = false;
    setLinks([]);
    setShortUrls({});
    setQrVisible({});
    setCopiedId(null);
    setConfirming(null);
    setConfirmed(false);
    setPending(undefined);
    setShorteningId(null);
    setError("");
    setNotice("");
    setLoadError(listAccessDenied);
    return true;
  }

  function finishMutation(current: number) {
    if (current !== generation.current) return;
    busy.current = false;
    setPending(undefined);
  }

  function setPresetExpiration(hours: number) {
    if (hours === 0) {
      setExpiresAt("");
      return;
    }
    const date = new Date(Date.now() + hours * 3600 * 1000);
    const localIso = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
    setExpiresAt(localIso);
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !confirmed ||
      busy.current ||
      loading ||
      loadError ||
      (kind === "quote" && !quotePublicationValid(quotePublication))
    )
      return;
    busy.current = true;
    setPending("publish");
    setError("");
    setNotice("");
    const current = generation.current;
    try {
      const response = await request("/v1/public-forms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId,
          objectName,
          kind,
          dailyLimit,
          ...(expiresAt
            ? { expiresAt: new Date(expiresAt).toISOString() }
            : {}),
          ...(kind === "quote"
            ? quotePublicationPayload(quotePublication)
            : {}),
          ...(logoImage ? { logoImage } : {}),
        }),
      });
      checkManagementResponse(response, kind, "publish");
      const body = z.object({ data: linkSchema }).parse(await response.json());
      if (current === generation.current) {
        setLinks((previous) => [body.data, ...previous]);
        if (body.data.shortUrl)
          setShortUrls((previous) => ({
            ...previous,
            [body.data.id]: body.data.shortUrl!,
          }));
        setConfirmed(false);
        if (kind === "quote") setQuotePublication(initialQuotePublication);
        setNotice("Enlace publicado. Puedes copiarlo y compartirlo.");
      }
      if (!body.data.shortUrl && current === generation.current) {
        setShorteningId(body.data.id);
        try {
          const shortUrl = await requestShortUrl(body.data.id);
          if (current === generation.current)
            setShortUrls((previous) => ({
              ...previous,
              [body.data.id]: shortUrl,
            }));
        } catch (cause) {
          if (
            current === generation.current &&
            !discardLinksIfAccessDenied(cause)
          )
            setError(
              "No se pudo acortar el enlace. Puedes usar el enlace completo.",
            );
        } finally {
          if (current === generation.current) setShorteningId(null);
        }
      }
    } catch (cause) {
      if (current === generation.current && !discardLinksIfAccessDenied(cause))
        setError(
          cause instanceof Error && !(cause instanceof z.ZodError)
            ? cause.message
            : managementError(500, kind),
        );
    } finally {
      finishMutation(current);
    }
  }

  async function revoke(link: PublicLink) {
    if (busy.current) return;
    busy.current = true;
    setPending(link.id);
    setError("");
    setNotice("");
    const current = generation.current;
    try {
      const response = await request(
        `/v1/public-forms/${encodeURIComponent(link.id)}`,
        { method: "DELETE" },
      );
      checkManagementResponse(response, kind);
      if (current === generation.current) {
        setLinks((previous) =>
          previous.map((item) =>
            item.id === link.id
              ? { ...item, revokedAt: new Date().toISOString() }
              : item,
          ),
        );
        setShortUrls((previous) => {
          const next = { ...previous };
          delete next[link.id];
          return next;
        });
        setNotice("Enlace revocado. Ya no admite nuevos envíos.");
      }
    } catch (cause) {
      if (current === generation.current && !discardLinksIfAccessDenied(cause))
        setError(
          cause instanceof Error ? cause.message : managementError(500, kind),
        );
    } finally {
      finishMutation(current);
    }
  }

  async function remove(link: PublicLink) {
    if (busy.current) return;
    busy.current = true;
    setPending(link.id);
    setError("");
    setNotice("");
    const current = generation.current;
    try {
      const response = await request(
        `/v1/public-forms/${encodeURIComponent(link.id)}?hard=true`,
        { method: "DELETE" },
      );
      checkManagementResponse(response, kind);
      if (current === generation.current) {
        setLinks((previous) => previous.filter((item) => item.id !== link.id));
        setConfirming(null);
        setNotice("Enlace eliminado.");
      }
    } catch (cause) {
      if (current === generation.current && !discardLinksIfAccessDenied(cause))
        setError(
          cause instanceof Error ? cause.message : managementError(500, kind),
        );
    } finally {
      finishMutation(current);
    }
  }

  async function copy(link: PublicLink, useShort = false) {
    const targetUrl = useShort
      ? shortUrls[link.id] || linkUrl(link)
      : linkUrl(link);
    try {
      await navigator.clipboard.writeText(targetUrl);
      const copyId = `${link.id}:${useShort ? "short" : "full"}`;
      setCopiedId(copyId);
      setNotice(t("Enlace copiado."));
      setTimeout(() => {
        setCopiedId((current) => (current === copyId ? null : current));
      }, 2000);
    } catch {
      setError(
        "No se pudo copiar. Selecciona el enlace y cópialo manualmente.",
      );
    }
  }

  async function handleShare(link: PublicLink) {
    const urlToShare = shortUrls[link.id] || linkUrl(link);
    if (!urlToShare) return;
    try {
      if (navigator.share) {
        await navigator.share({
          title: screenTitle ? `${screenTitle} · Savia` : "Enlace público",
          text: t(
            "Comparte este formulario para recibir solicitudes sin iniciar sesión. Cada envío requiere una verificación de seguridad.",
          ),
          url: urlToShare,
        });
      } else {
        await copy(link, true);
      }
    } catch (err: unknown) {
      if ((err as Error)?.name !== "AbortError") {
        void copy(link, true);
      }
    }
  }

  async function requestShortUrl(linkId: string) {
    const response = await request(
      `/v1/public-forms/${encodeURIComponent(linkId)}/short-url`,
      { method: "POST" },
    );
    checkManagementResponse(response, kind);
    const { data } = z
      .object({ data: z.object({ shortUrl: z.string().url() }) })
      .parse(await response.json());
    return data.shortUrl;
  }

  async function shortenUrl(link: PublicLink) {
    if (!linkUrl(link) || shorteningId) return;
    const current = generation.current;
    setShorteningId(link.id);
    setError("");
    try {
      const shortUrl = await requestShortUrl(link.id);
      if (current !== generation.current) return;
      setShortUrls((previous) => ({ ...previous, [link.id]: shortUrl }));
      setNotice(t("Enlace corto generado."));
    } catch (cause) {
      if (current === generation.current && !discardLinksIfAccessDenied(cause))
        setError(
          "No se pudo acortar el enlace. Puedes usar el enlace completo.",
        );
    } finally {
      if (current === generation.current) setShorteningId(null);
    }
  }

  function toggleQr(linkId: string) {
    setQrVisible((previous) => ({ ...previous, [linkId]: !previous[linkId] }));
  }

  async function handleLogoFile(file: File | undefined) {
    if (!file) return;
    setLogoLoading(true);
    setLogoError("");
    try {
      setLogoImage(await fileToLogoImage(file));
    } catch (cause) {
      setLogoError(
        cause instanceof Error ? cause.message : "No se pudo leer el logo.",
      );
      setLogoImage(null);
    } finally {
      setLogoLoading(false);
      if (logoInputRef.current) logoInputRef.current.value = "";
    }
  }

  function clearLogo() {
    setLogoImage(null);
    setLogoError("");
    if (logoInputRef.current) logoInputRef.current.value = "";
  }

  return (
    <section
      className={`public-link-manager grid min-w-0 gap-6 pb-20 ${kind === "quote" ? "public-link-manager--quote" : ""}`}
      aria-labelledby={`${id}-heading`}
      lang={locale}
    >
      {onBack && (
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onBack}
            className="gap-2 text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span>{t("Volver a la configuración")}</span>
          </Button>
        </div>
      )}

      {/* Header section */}
      <header className="savia-surface-card rounded-2xl border p-5 sm:p-6 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2.5">
              <span className="flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Globe className="size-5" aria-hidden="true" />
              </span>
              <h2
                id={`${id}-heading`}
                className="text-lg sm:text-xl font-semibold tracking-tight"
              >
                {kind === "quote" ? quoteText("heading") : t("Enlace público")}
              </h2>
            </div>
            <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
              {kind === "quote"
                ? quoteText("intro")
                : t(
                    "Comparte este formulario para recibir solicitudes sin iniciar sesión. Cada envío requiere una verificación de seguridad.",
                  )}
            </p>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-center">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
              <ShieldCheck className="size-3.5" aria-hidden="true" />
              <span>{t("Verificación de seguridad")}</span>
            </span>
          </div>
        </div>
      </header>

      {/* Form creation card */}
      <div className="savia-surface-card rounded-2xl border p-5 sm:p-6 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-x-2">
          <h3 className="text-base font-semibold flex items-center gap-2">
            <Sparkles className="size-4 text-primary" aria-hidden="true" />
            <span>{t("Nuevo enlace público")}</span>
          </h3>
          {kind === "quote" && <PublicQuoteGuide />}
        </div>

        <form
          onSubmit={publish}
          aria-busy={pending === "publish"}
          className="grid gap-5"
        >
          <div
            className="grid min-w-0 gap-5 sm:grid-cols-2"
            data-savia-tour-title={
              kind === "quote" ? quoteText("createGuideTitle") : undefined
            }
            data-savia-tour={
              kind === "quote" ? quoteText("createGuide") : undefined
            }
            data-savia-tour-order={kind === "quote" ? "1" : undefined}
          >
            <div className="grid min-w-0 gap-2">
              <label className="grid min-w-0 gap-1.5 text-sm font-medium">
                <span className="flex items-center gap-1.5">
                  <Calendar
                    className="size-3.5 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span>{t("Vence el (opcional)")}</span>
                </span>
                <Input
                  type="datetime-local"
                  value={expiresAt}
                  onChange={(event) => setExpiresAt(event.target.value)}
                  disabled={!!pending}
                  className="bg-background font-normal"
                />
              </label>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => setPresetExpiration(24)}
                  className="rounded-md border border-border/70 px-2 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
                  disabled={!!pending}
                >
                  {t("24 horas")}
                </button>
                <button
                  type="button"
                  onClick={() => setPresetExpiration(24 * 7)}
                  className="rounded-md border border-border/70 px-2 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
                  disabled={!!pending}
                >
                  {t("7 días")}
                </button>
                <button
                  type="button"
                  onClick={() => setPresetExpiration(24 * 30)}
                  className="rounded-md border border-border/70 px-2 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
                  disabled={!!pending}
                >
                  {t("30 días")}
                </button>
                {expiresAt && (
                  <button
                    type="button"
                    onClick={() => setPresetExpiration(0)}
                    className="rounded-md border border-border/70 px-2 py-0.5 text-xs text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
                    disabled={!!pending}
                  >
                    {t("Sin vencimiento")}
                  </button>
                )}
              </div>
            </div>

            <div className="grid min-w-0 gap-2">
              <label className="grid min-w-0 gap-1.5 text-sm font-medium">
                <span className="flex items-center gap-1.5">
                  <Clock
                    className="size-3.5 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span>{t("Máximo de envíos al día")}</span>
                </span>
                <Input
                  type="number"
                  min={1}
                  max={1000}
                  step={1}
                  required
                  value={dailyLimit}
                  onChange={(event) =>
                    setDailyLimit(Number(event.target.value))
                  }
                  disabled={!!pending}
                  className="bg-background font-normal"
                />
              </label>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {[10, 25, 50, 100].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setDailyLimit(preset)}
                    className={`rounded-md border px-2 py-0.5 text-xs transition-colors cursor-pointer ${
                      dailyLimit === preset
                        ? "border-primary bg-primary/10 text-primary font-medium"
                        : "border-border/70 text-muted-foreground hover:bg-muted hover:text-foreground"
                    }`}
                    disabled={!!pending}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {kind === "quote" && (
            <QuotePublicationOptionsPanel
              value={quotePublication}
              onChange={setQuotePublication}
              disabled={!!pending}
            />
          )}

          <div className="grid min-w-0 gap-2">
            <span className="flex items-center gap-1.5 text-sm font-medium">
              <ImagePlus
                className="size-3.5 text-muted-foreground"
                aria-hidden="true"
              />
              <span>{t("Logo del formulario (opcional)")}</span>
            </span>
            <input
              ref={logoInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              aria-label={t("Logo del formulario (opcional)")}
              disabled={!!pending || logoLoading}
              onChange={(event) => void handleLogoFile(event.target.files?.[0])}
            />
            {logoImage && isSafeLogoImage(logoImage) ? (
              <div className="flex items-center gap-3 rounded-xl border border-border/80 bg-muted/20 p-3">
                <img
                  src={logoImage}
                  alt={t("Vista previa del logo")}
                  className="h-12 w-auto max-w-40 rounded-md border border-border/60 bg-background object-contain"
                />
                <div className="grid gap-1">
                  <p className="text-xs text-muted-foreground">
                    {t("Este logo se mostrará en el formulario público.")}
                  </p>
                  <button
                    type="button"
                    onClick={clearLogo}
                    disabled={!!pending || logoLoading}
                    className="inline-flex w-fit items-center gap-1 rounded-md border border-border/70 px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                  >
                    <X className="size-3" aria-hidden="true" />
                    <span>{t("Quitar logo")}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-2"
                  disabled={!!pending || logoLoading}
                  onClick={() => logoInputRef.current?.click()}
                >
                  {logoLoading ? (
                    <Loader2
                      className="size-4 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <ImagePlus className="size-4" aria-hidden="true" />
                  )}
                  <span>
                    {logoLoading ? t("Procesando logo…") : t("Adjuntar logo")}
                  </span>
                </Button>
                <span className="text-xs text-muted-foreground">
                  {t("PNG, JPEG o WebP de 2 MB o menos.")}
                </span>
              </div>
            )}
            {logoError && (
              <p role="alert" className="text-xs text-destructive">
                {Object.hasOwn(publicFormsMessages, logoError)
                  ? t(logoError as keyof typeof publicFormsMessages)
                  : logoError}
              </p>
            )}
          </div>

          <div
            className="rounded-xl border border-border/80 bg-muted/20 p-3.5"
            data-savia-tour-title={
              kind === "quote" ? quoteText("confirmGuideTitle") : undefined
            }
            data-savia-tour={
              kind === "quote" ? quoteText("confirmGuide") : undefined
            }
            data-savia-tour-order={kind === "quote" ? "3" : undefined}
          >
            <label className="flex items-start gap-2.5 text-sm leading-normal cursor-pointer">
              <Checkbox
                className="mt-0.5"
                checked={confirmed}
                onCheckedChange={(checked) => setChecked(checked, setConfirmed)}
                disabled={!!pending}
              />
              <div className="space-y-0.5">
                <span className="font-medium text-foreground">
                  {t(
                    "Publicar la versión actual del formulario. Los cambios posteriores requieren un enlace nuevo.",
                  )}
                </span>
                <p className="text-xs text-muted-foreground">
                  {t(
                    "Snapshot seguro: los cambios posteriores en la pantalla no afectarán este enlace.",
                  )}
                </p>
              </div>
            </label>
          </div>

          <div className="flex items-center gap-3">
            <Button
              type="submit"
              className="gap-2 font-medium"
              disabled={
                !confirmed ||
                !!pending ||
                loading ||
                !!loadError ||
                (kind === "quote" && !quotePublicationValid(quotePublication))
              }
            >
              {pending === "publish" ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  <span>{t("Publicando…")}</span>
                </>
              ) : (
                <>
                  <Globe className="size-4" aria-hidden="true" />
                  <span>{t("Publicar enlace")}</span>
                </>
              )}
            </Button>
          </div>
        </form>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive flex items-start gap-2.5"
        >
          <ShieldAlert
            className="size-4.5 mt-0.5 shrink-0"
            aria-hidden="true"
          />
          <p className="leading-relaxed">
            {Object.hasOwn(publicFormsMessages, error)
              ? t(error as keyof typeof publicFormsMessages)
              : error}
          </p>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="rounded-xl border border-primary/20 bg-primary/5 p-4 text-sm text-foreground flex items-start gap-2.5"
        >
          <Check
            className="size-4.5 text-primary mt-0.5 shrink-0"
            aria-hidden="true"
          />
          <p className="leading-relaxed">
            {Object.hasOwn(publicFormsMessages, notice)
              ? t(notice as keyof typeof publicFormsMessages)
              : notice}
          </p>
        </div>
      )}

      {/* Published links list */}
      <div
        className="savia-surface-card rounded-2xl border p-5 sm:p-6 shadow-xs space-y-4"
        data-savia-tour-title={
          kind === "quote" ? quoteText("shareGuideTitle") : undefined
        }
        data-savia-tour={kind === "quote" ? quoteText("shareGuide") : undefined}
        data-savia-tour-order={kind === "quote" ? "4" : undefined}
      >
        <h3 className="text-base font-semibold flex items-center justify-between">
          <span className="flex items-center gap-2">
            <Link2 className="size-4 text-primary" aria-hidden="true" />
            <span>{t("Enlaces publicados")}</span>
          </span>
          {links.length > 0 && (
            <span className="text-xs font-normal text-muted-foreground">
              {links.length}
            </span>
          )}
        </h3>

        {loading ? (
          <div
            role="status"
            className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground"
          >
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            <span>{t("Cargando enlaces…")}</span>
          </div>
        ) : loadError ? (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert" className="text-sm text-destructive">
              {t(loadError)}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setLoadAttempt((attempt) => attempt + 1)}
            >
              {t("Reintentar carga")}
            </Button>
          </div>
        ) : links.length ? (
          <ul className="m-0 grid min-w-0 list-none gap-4 p-0">
            {links.map((link) => {
              const expired =
                !!link.expiresAt && Date.parse(link.expiresAt) <= now;
              const unavailable = !!link.revokedAt || expired;
              const url = linkUrl(link);
              const shortUrl = shortUrls[link.id];
              const showingQr = !!qrVisible[link.id] && !unavailable && !!url;
              const fileBase = `form-${(link.token || link.id).slice(0, 12).replace(/[^A-Za-z0-9_-]+/g, "-")}`;
              const fullCopied = copiedId === `${link.id}:full`;
              const shortCopied = copiedId === `${link.id}:short`;

              return (
                <li
                  key={link.id}
                  className="rounded-xl border border-border/80 bg-background/50 p-4 sm:p-5 transition-all space-y-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">
                      {kind === "quote" && link.title && (
                        <span className="basis-full break-words text-base font-semibold">
                          {link.title}
                        </span>
                      )}
                      {link.revokedAt ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/60 px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                          <Ban className="size-3" aria-hidden="true" />
                          <span>{t("Revocado")}</span>
                        </span>
                      ) : expired ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/20 bg-amber-500/10 px-2.5 py-0.5 text-xs font-medium text-amber-600 dark:text-amber-400">
                          <Clock className="size-3" aria-hidden="true" />
                          <span>{t("Vencido")}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                          <span
                            className="size-1.5 rounded-full bg-emerald-500 animate-pulse"
                            aria-hidden="true"
                          />
                          <span>{t("Activo")}</span>
                        </span>
                      )}

                      <span className="rounded-md bg-muted/40 px-2 py-0.5 text-xs text-muted-foreground">
                        {t("%{count} envíos al día", {
                          count: link.dailyLimit,
                        })}
                      </span>

                      <span className="rounded-md bg-muted/40 px-2 py-0.5 text-xs text-muted-foreground">
                        {link.expiresAt
                          ? t("Vence: %{date}", {
                              date: new Date(link.expiresAt).toLocaleString(
                                intlLocale(locale),
                              ),
                            })
                          : t("Sin vencimiento")}
                      </span>
                      {isSafeLogoImage(link.logoImage) && (
                        <span className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-background px-1.5 py-0.5">
                          <img
                            src={link.logoImage}
                            alt={t("Logo del formulario")}
                            className="h-5 w-auto max-w-16 object-contain"
                          />
                          <span className="text-xs text-muted-foreground">
                            {t("Con logo")}
                          </span>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="grid min-w-0 gap-3">
                    <div className="grid min-w-0 gap-1.5">
                      <span className="text-xs font-medium text-muted-foreground">
                        {kind === "quote"
                          ? quoteText("customer")
                          : t("Enlace completo")}
                      </span>
                      <div className="flex min-w-0 items-center gap-2">
                        <Input
                          aria-label={t("Dirección del enlace público")}
                          className="min-w-0 bg-muted/30 font-mono text-xs sm:text-sm"
                          value={url}
                          readOnly
                          onFocus={(event) => event.target.select()}
                        />
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              variant="outline"
                              size={kind === "quote" ? "sm" : "icon"}
                              className={
                                kind === "quote" ? "min-h-11 gap-2" : undefined
                              }
                              aria-label={t("Copiar enlace")}
                              onClick={() => void copy(link)}
                              disabled={unavailable || !url}
                            >
                              {fullCopied ? (
                                <Check
                                  className="size-4 text-emerald-500"
                                  aria-hidden="true"
                                />
                              ) : (
                                <Copy className="size-4" aria-hidden="true" />
                              )}
                              {kind === "quote" && (
                                <span>{t("Copiar enlace")}</span>
                              )}
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>
                            {fullCopied ? t("¡Copiado!") : t("Copiar enlace")}
                          </TooltipContent>
                        </Tooltip>
                      </div>
                    </div>
                    <div className="grid min-w-0 gap-1.5">
                      <span className="text-xs font-medium text-muted-foreground">
                        {t("Enlace corto")}
                      </span>
                      <div className="flex min-w-0 items-center gap-2">
                        {shortUrl ? (
                          <Input
                            aria-label={t("Dirección del enlace corto")}
                            className="min-w-0 bg-muted/30 font-mono text-xs sm:text-sm"
                            value={shortUrl}
                            readOnly
                            onFocus={(event) => event.target.select()}
                          />
                        ) : (
                          <span className="flex h-9 min-w-0 flex-1 items-center rounded-md border border-dashed px-3 text-xs text-muted-foreground">
                            {shorteningId === link.id
                              ? t("Generando enlace corto…")
                              : kind === "quote"
                                ? quoteText("shortOptional")
                                : t("No se pudo generar el enlace corto.")}
                          </span>
                        )}
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              aria-label={t("Copiar enlace corto")}
                              onClick={() => void copy(link, true)}
                              disabled={unavailable || !shortUrl}
                            >
                              {shortCopied ? (
                                <Check
                                  className="size-4 text-emerald-500"
                                  aria-hidden="true"
                                />
                              ) : (
                                <Copy className="size-4" aria-hidden="true" />
                              )}
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>
                            {shortCopied
                              ? t("¡Copiado!")
                              : t("Copiar enlace corto")}
                          </TooltipContent>
                        </Tooltip>
                        {!shortUrl && !unavailable && (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                aria-label={
                                  shorteningId === link.id
                                    ? t("Acortando…")
                                    : t("Acortar URL")
                                }
                                onClick={() => void shortenUrl(link)}
                                disabled={shorteningId === link.id}
                              >
                                {shorteningId === link.id ? (
                                  <Loader2
                                    className="size-4 animate-spin"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <Link2
                                    className="size-4"
                                    aria-hidden="true"
                                  />
                                )}
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>
                              {shorteningId === link.id
                                ? t("Acortando…")
                                : t("Acortar URL")}
                            </TooltipContent>
                          </Tooltip>
                        )}
                      </div>
                    </div>
                  </div>

                  {kind === "quote" && (
                    <QuotePublicationSharing
                      link={link}
                      customerUrl={url}
                      unavailable={unavailable}
                    />
                  )}

                  <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
                    {canShare && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            aria-label={t("Compartir")}
                            onClick={() => void handleShare(link)}
                            disabled={unavailable}
                          >
                            <Share2 className="size-4" aria-hidden="true" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{t("Compartir")}</TooltipContent>
                      </Tooltip>
                    )}
                    {url && !unavailable && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            asChild
                          >
                            <a
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={t("Abrir enlace")}
                              className="max-sm:size-11"
                            >
                              <ExternalLink
                                className="size-4"
                                aria-hidden="true"
                              />
                            </a>
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{t("Abrir enlace")}</TooltipContent>
                      </Tooltip>
                    )}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          aria-label={
                            showingQr ? t("Ocultar QR") : t("Mostrar QR")
                          }
                          onClick={() => toggleQr(link.id)}
                          disabled={unavailable || !url}
                          aria-expanded={showingQr}
                        >
                          <QrCode className="size-4" aria-hidden="true" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        {showingQr ? t("Ocultar QR") : t("Mostrar QR")}
                      </TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={
                            pending === link.id
                              ? t("Revocando…")
                              : t("Revocar enlace")
                          }
                          onClick={() => void revoke(link)}
                          disabled={unavailable || !!pending}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          <Ban className="size-4" aria-hidden="true" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        {pending === link.id
                          ? t("Revocando…")
                          : t("Revocar enlace")}
                      </TooltipContent>
                    </Tooltip>
                    {unavailable && confirming !== link.id && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={t("Eliminar enlace")}
                            onClick={() => setConfirming(link.id)}
                            disabled={!!pending}
                            className="text-destructive hover:bg-destructive/10"
                          >
                            <Trash2 className="size-4" aria-hidden="true" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{t("Eliminar enlace")}</TooltipContent>
                      </Tooltip>
                    )}
                  </div>

                  {/* Delete Confirmation Box */}
                  {unavailable && confirming === link.id && (
                    <div
                      className="grid gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm"
                      role="group"
                    >
                      <p className="break-words font-medium text-destructive">
                        {t("¿Eliminar este enlace y su historial de envíos?")}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          onClick={() => void remove(link)}
                          disabled={!!pending}
                          className="gap-1.5"
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                          <span>
                            {pending === link.id
                              ? t("Eliminando…")
                              : t("Eliminar enlace")}
                          </span>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setConfirming(null)}
                          disabled={!!pending}
                        >
                          {t("Cancelar")}
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* QR Code Container */}
                  {showingQr && (
                    <div className="pt-2">
                      <PublicLinkQr url={url} fileBase={fileBase} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border/80 p-8 text-center gap-2">
            <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Link2 className="size-5" aria-hidden="true" />
            </span>
            <p className="text-sm font-medium text-foreground">
              {t("Aún no hay enlaces publicados para este formulario.")}
            </p>
            <p className="max-w-md text-xs text-muted-foreground text-balance !mx-auto">
              {t(
                "Configura la vigencia y el límite de envíos arriba y haz clic en Publicar enlace para compartirlo.",
              )}
            </p>
          </div>
        )}
      </div>

      {kind === "quote" && (
        <QuoteLinkManager tenantId={tenantId} request={request} />
      )}
    </section>
  );
}
