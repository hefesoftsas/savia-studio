import { inflateSync, strFromU8 } from "fflate";
import type { packBrandIcon } from "./compact-brand-icon-data";

/** Only generated modules with large SVG payloads import this decoder. */
export function decodeBrandIcon(
  encoded: string,
): ReturnType<typeof packBrandIcon> {
  const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
  return JSON.parse(strFromU8(inflateSync(bytes)));
}
