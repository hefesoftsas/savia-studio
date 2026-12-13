import type { Trace } from "./types";

const signatures: Record<string, string> = {
  "image/png": "\x89PNG\r\n\x1a\n",
  "image/jpeg": "\xff\xd8\xff",
  "image/gif": "GIF8",
  "application/pdf": "%PDF-",
};
export async function readPreview(
  response: Response,
  trace: Trace,
  secrets: string[],
) {
  const type =
    response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ??
    "";
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > 2000000) {
          await reader.cancel();
          throw new Error("Respuesta demasiado grande.");
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (trace.debug) {
    trace.debug.responseBytes = bytes.length;
    trace.debug.contentType = /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : "";
  }
  if (type.startsWith("image/") || type === "application/pdf") {
    if (bytes.length <= 128 * 1024) {
      let binary = "";
      for (let start = 0; start < bytes.length; start += 8192)
        binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
      const valid = Object.hasOwn(signatures, type)
        ? binary.startsWith(signatures[type])
        : type === "image/webp" &&
          binary.startsWith("RIFF") &&
          binary.slice(8, 12) === "WEBP";
      if (valid && !secrets.some((secret) => secret && binary.includes(secret)))
        trace.media = { type, base64: btoa(binary) };
    }
    return JSON.stringify({ bytes: bytes.length });
  }
  const raw = new TextDecoder().decode(bytes);
  if (
    [
      "text/html",
      "text/xml",
      "application/xml",
      "text/plain",
      "application/xhtml+xml",
    ].includes(type) &&
    !/(?:bearer\s|basic\s|password|passwd|authorization|token|secret|api.?key|session|sesion|nomUsu|sample_username|cookie)/i.test(
      raw,
    ) &&
    !secrets.some((secret) => secret && raw.includes(secret))
  )
    trace.textPreview = raw.slice(0, 65536);
  return raw;
}
