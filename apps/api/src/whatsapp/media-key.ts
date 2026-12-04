export const whatsappInboundMediaPrefix = "whatsapp/inbound/";

export async function whatsappInboundMediaKey(
  date: string,
  tenantId: number,
  connectionId: string,
  messageId: string,
): Promise<string> {
  const bytes = new TextEncoder().encode(`${connectionId}:${messageId}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hash = Array.from(digest, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `${whatsappInboundMediaPrefix}${date}/${tenantId}/${hash}`;
}
