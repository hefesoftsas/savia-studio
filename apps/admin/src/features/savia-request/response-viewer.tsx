import type { RequestTrace } from "./types";

type ResponseViewerProps = Pick<
  RequestTrace,
  "debug" | "media" | "textPreview"
>;

const SAFE_IMAGE_TYPES = new Set([
  "image/avif",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
]);
const SAFE_TEXT_TYPES = new Set([
  "application/xml",
  "text/html",
  "text/plain",
  "text/xml",
  "application/xhtml+xml",
]);
const MAX_PREVIEW_BASE64_CHARS = 2 * 1024 * 1024;

export function ResponseViewer({
  debug,
  media,
  textPreview,
}: ResponseViewerProps) {
  const contentType = normalizeContentType(
    media?.type || debug?.contentType || "",
  );
  const base64 = media?.base64;
  const tooLarge = Boolean(base64 && base64.length > MAX_PREVIEW_BASE64_CHARS);

  if (
    base64 &&
    !tooLarge &&
    SAFE_IMAGE_TYPES.has(contentType) &&
    isBase64(base64)
  ) {
    return (
      <figure className="space-y-2 rounded-md bg-muted/30 p-3">
        <img
          alt={`Vista previa de respuesta ${contentType}`}
          className="max-h-96 max-w-full rounded object-contain"
          src={`data:${contentType};base64,${base64}`}
        />
        <figcaption className="text-xs text-muted-foreground">
          Imagen recibida ({contentType})
        </figcaption>
      </figure>
    );
  }

  if (
    base64 &&
    !tooLarge &&
    contentType === "application/pdf" &&
    isBase64(base64)
  ) {
    return (
      <div className="space-y-2">
        <iframe
          className="h-96 w-full rounded border bg-background"
          title="Vista previa segura del PDF"
          sandbox=""
          src={`data:application/pdf;base64,${base64}`}
        />
        <p className="text-xs text-muted-foreground">
          Vista previa del PDF aislada en un marco sin permisos.
        </p>
      </div>
    );
  }

  if (textPreview !== undefined && SAFE_TEXT_TYPES.has(contentType)) {
    return (
      <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/30 p-3 text-xs">
        <code>{textPreview}</code>
      </pre>
    );
  }

  if (media || textPreview !== undefined) {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        {tooLarge
          ? "La respuesta supera el tamaño permitido para la vista previa."
          : "El tipo de respuesta no admite vista previa segura. Puedes revisar los metadatos de la respuesta."}
      </p>
    );
  }
  return null;
}

function normalizeContentType(value: string) {
  return value.split(";", 1)[0]?.trim().toLowerCase() ?? "";
}

function isBase64(value: string) {
  return (
    value.length > 0 &&
    value.length % 4 === 0 &&
    /^[A-Za-z0-9+/]*={0,2}$/.test(value)
  );
}
