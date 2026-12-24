import { createHash } from "node:crypto";

export function toolName(label: string, id: string) {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 44);
  return (
    "savia_" +
    slug +
    "_" +
    createHash("sha256").update(id).digest("hex").slice(0, 12)
  );
}
