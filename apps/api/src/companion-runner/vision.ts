export const companionVisionMaxImageBytes = 512 * 1024;
export const companionVisionMaxRequestBytes = 1024 * 1024;

/** The Runner accepts inline images only. It never fetches third-party URLs. */
export function companionImageBytes(
  url: unknown,
  expectedMediaType?: unknown,
): number | undefined {
  if (typeof url !== "string") return;
  const comma = url.indexOf(",");
  const prefix = url.slice(0, comma);
  const mediaType = /^data:(image\/(?:png|jpeg|webp));base64$/.exec(
    prefix,
  )?.[1];
  if (
    !mediaType ||
    (expectedMediaType !== undefined && expectedMediaType !== mediaType)
  )
    return;
  const encoded = url.slice(comma + 1);
  if (
    !encoded.length ||
    encoded.length % 4 !== 0 ||
    encoded.length > Math.ceil(companionVisionMaxImageBytes / 3) * 4 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)
  )
    return;
  const bytes =
    (encoded.length / 4) * 3 -
    (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0);
  if (bytes > companionVisionMaxImageBytes) return;
  const header = atob(encoded.slice(0, 16));
  const matches =
    mediaType === "image/png"
      ? header.startsWith("\x89PNG\r\n\x1a\n")
      : mediaType === "image/jpeg"
        ? header.startsWith("\xff\xd8\xff")
        : header.startsWith("RIFF") && header.slice(8, 12) === "WEBP";
  return matches ? bytes : undefined;
}

export function companionChatAttachments(
  messages: readonly unknown[],
): "text" | "vision" | "unsupported" {
  let total = 0;
  for (const candidate of messages) {
    if (
      typeof candidate !== "object" ||
      !candidate ||
      !("parts" in candidate) ||
      !Array.isArray(candidate.parts)
    )
      continue;
    for (const part of candidate.parts) {
      if (part?.type !== "file") continue;
      if (
        !("role" in candidate) ||
        candidate.role !== "user" ||
        typeof part.mediaType !== "string"
      )
        return "unsupported";
      const bytes = companionImageBytes(part.url, part.mediaType);
      if (!bytes) return "unsupported";
      total += bytes;
      if (total > companionVisionMaxImageBytes) return "unsupported";
    }
  }
  return total ? "vision" : "text";
}
