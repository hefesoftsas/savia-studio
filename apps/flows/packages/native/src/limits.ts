export const MAX_MANUAL_INPUT_BYTES = 32_000;
export const MAX_WORKFLOW_CONTEXT_BYTES = 256_000;
export const CONTEXT_TOO_LARGE = "Execution context exceeds 256 KB";

const utf8 = new TextEncoder();

export function exceedsUtf8Limit(text: string, maxBytes: number): boolean {
  return text.length > maxBytes || utf8.encode(text).byteLength > maxBytes;
}
