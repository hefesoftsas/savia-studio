import { PLUGIN_PROJECT_MAX_BYTES } from "@savia/studio-shared/plugin-projects";
import { fail } from "./context";

// Leave room for the other columns within D1's 2 MB row limit.
const MAX_STORED_BYTES = 1_800_000;
// JSON escaping can expand each validated file character by up to six bytes.
const MAX_JSON_BYTES = PLUGIN_PROJECT_MAX_BYTES * 6;
const FORMAT = "savia.plugin-files.gzip.v1";
const FRAGMENTS = "savia.plugin-files.fragments.gzip.v1";
const encoder = new TextEncoder();

// A long embedded asset may occur in both the compiled entry and the editable
// files, farther apart than gzip's 32 KiB history. Store a back-reference only
// for an exact duplicate. JSON fragments preserve all quoting and path names.
const ASSET = /[a-zA-Z0-9+/_-]{4096,}/g;
const MAX_PARTS = 2 * Math.floor(MAX_JSON_BYTES / 4096) + 1;
function splitRepeatedAssets(
  json: string,
): Uint8Array<ArrayBuffer> | undefined {
  const first = new Map<string, number>();
  const parts: (string | number)[] = [];
  let start = 0;
  let reused = false;
  for (const { 0: asset, index } of json.matchAll(ASSET)) {
    const previous = first.get(asset);
    parts.push(json.slice(start, index));
    if (previous === undefined) {
      first.set(asset, parts.length);
      parts.push(asset);
    } else {
      reused = true;
      parts.push(previous);
    }
    start = index + asset.length;
  }
  if (!reused) return;
  parts.push(json.slice(start));
  const bytes = encoder.encode(JSON.stringify(parts));
  return bytes.length <= MAX_JSON_BYTES ? bytes : undefined;
}

function restoreFragments(text: string): string {
  const parts: unknown = JSON.parse(text);
  if (
    !Array.isArray(parts) ||
    !parts.length ||
    parts.length > MAX_PARTS ||
    parts.length % 2 !== 1
  )
    throw new Error("Invalid plugin source fragments.");
  const output: string[] = [];
  const sizes: number[] = [];
  let size = 0;
  for (let i = 0; i < parts.length; i++) {
    const part: unknown = parts[i];
    if (typeof part === "string") {
      output.push(part);
      sizes.push(encoder.encode(part).length);
    } else {
      // Only an earlier literal asset can be referenced. Count UTF-8 bytes
      // before joining so a short list of indices cannot expand unboundedly.
      if (
        i % 2 !== 1 ||
        typeof part !== "number" ||
        !Number.isInteger(part) ||
        part < 1 ||
        part >= i ||
        part % 2 !== 1 ||
        typeof parts[part] !== "string"
      )
        throw new Error("Invalid plugin source reference.");
      output.push(parts[part]);
      sizes.push(sizes[part]!);
    }
    size += sizes[i]!;
    if (size > MAX_JSON_BYTES)
      throw new Error("Expanded plugin source exceeds the storage limit.");
  }
  return output.join("");
}

async function gzipEnvelope(bytes: Uint8Array<ArrayBuffer>, format: string) {
  const compressed = new Uint8Array(
    await new Response(
      new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip")),
    ).arrayBuffer(),
  );
  // Avoid materializing a large binary string when base64 alone cannot fit.
  if (4 * Math.ceil(compressed.length / 3) > MAX_STORED_BYTES) return;
  let binary = "";
  for (let offset = 0; offset < compressed.length; offset += 8192)
    binary += String.fromCharCode(
      ...compressed.subarray(offset, offset + 8192),
    );
  const stored = JSON.stringify({ format, data: btoa(binary) });
  // The envelope, version and base64 alphabet are all ASCII.
  return stored.length <= MAX_STORED_BYTES ? stored : undefined;
}

export async function encodePluginFilesJson(
  json: string,
  { compressIfSmaller = false }: { compressIfSmaller?: boolean } = {},
): Promise<string> {
  const bytes = encoder.encode(json);
  if (bytes.length > MAX_JSON_BYTES)
    return fail("Plugin source exceeds the storage limit.", 413);
  // Leave small patches readable. Large checkpoints and proposals benefit
  // from compression even when they already fit in a single database row.
  if (
    bytes.length <= MAX_STORED_BYTES &&
    (!compressIfSmaller || bytes.length < 4096)
  )
    return json;
  const stored = await gzipEnvelope(bytes, FORMAT);
  if (stored && (bytes.length > MAX_STORED_BYTES || stored.length < bytes.length))
    return stored;
  if (bytes.length <= MAX_STORED_BYTES) return json;

  // Preserve existing rows and use the new encoding only where uploads
  // previously failed. Neither the project nor the D1 budget changes.
  const fragments = splitRepeatedAssets(json);
  const compact = fragments && (await gzipEnvelope(fragments, FRAGMENTS));
  if (compact) return compact;
  return fail(
    "Plugin source exceeds the storage limit after compression.",
    413,
  );
}

export async function decodePluginFilesJson(stored: string): Promise<string> {
  const envelope: unknown = JSON.parse(stored);
  if (
    !envelope ||
    typeof envelope !== "object" ||
    !("format" in envelope) ||
    (envelope.format !== FORMAT && envelope.format !== FRAGMENTS)
  )
    return stored;
  if (!("data" in envelope) || typeof envelope.data !== "string")
    throw new Error("Invalid compressed plugin source.");
  const bytes = Uint8Array.from(atob(envelope.data), (value) =>
    value.charCodeAt(0),
  );
  const reader = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"))
    .getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > MAX_JSON_BYTES) {
        await reader.cancel();
        throw new Error("Expanded plugin source exceeds the storage limit.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const decoded = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    decoded.set(chunk, offset);
    offset += chunk.length;
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(decoded);
  return envelope.format === FRAGMENTS ? restoreFragments(text) : text;
}
