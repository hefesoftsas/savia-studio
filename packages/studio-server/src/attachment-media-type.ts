/** Parameters such as a multipart charset are independent of the allowed media type. */
export function acceptsAttachmentMediaType(
  accept: readonly string[],
  value: string,
): boolean {
  if (!accept.length) return true;
  const media = value.split(";", 1)[0].trim().toLowerCase();
  return accept.some((entry) => {
    const allowed = entry.toLowerCase();
    return (
      allowed === media ||
      (allowed.endsWith("/*") && media.startsWith(allowed.slice(0, -1)))
    );
  });
}
