// The synchronous entry works in both WebView and Bun AOT without loading Node worker threads.
import { unzipSync } from "fflate/browser";

const MAX_ZIP_ENTRIES = 128;
const MAX_ENTRY_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_UNCOMPRESSED_BYTES = 16 * 1024 * 1024;
const MAX_OUTPUT_CHARACTERS = 100_000;
function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function invalid(message: string): Error {
  return new Error(`Office document ${message}.`);
}

function preflightZip(
  bytes: Uint8Array,
): Map<string, { size: number; crc: number }> {
  const minEocd = Math.max(0, bytes.length - 65_557);
  let eocd = -1;
  for (let offset = bytes.length - 22; offset >= minEocd; offset--) {
    if (read32(bytes, offset) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) throw invalid("is invalid or corrupt");

  const disk = read16(bytes, eocd + 4);
  const centralDisk = read16(bytes, eocd + 6);
  const diskEntries = read16(bytes, eocd + 8);
  const entries = read16(bytes, eocd + 10);
  const centralSize = read32(bytes, eocd + 12);
  const centralOffset = read32(bytes, eocd + 16);
  const commentLength = read16(bytes, eocd + 20);
  if (
    disk !== 0 ||
    centralDisk !== 0 ||
    diskEntries !== entries ||
    entries === 0xffff ||
    centralSize === 0xffffffff ||
    centralOffset === 0xffffffff ||
    eocd + 22 + commentLength !== bytes.length ||
    centralOffset + centralSize > eocd ||
    entries > MAX_ZIP_ENTRIES
  ) {
    throw invalid("is invalid or exceeds the archive entry limits");
  }

  let offset = centralOffset;
  let totalUncompressed = 0;
  const names = new Set<string>();
  const expectedEntries = new Map<string, { size: number; crc: number }>();
  for (let index = 0; index < entries; index++) {
    if (read32(bytes, offset) !== 0x02014b50)
      throw invalid("is invalid or corrupt");
    const flags = read16(bytes, offset + 8);
    const compression = read16(bytes, offset + 10);
    const crc = read32(bytes, offset + 16);
    const compressedSize = read32(bytes, offset + 20);
    const uncompressedSize = read32(bytes, offset + 24);
    const nameLength = read16(bytes, offset + 28);
    const extraLength = read16(bytes, offset + 30);
    const entryCommentLength = read16(bytes, offset + 32);
    const localOffset = read32(bytes, offset + 42);
    const next = offset + 46 + nameLength + extraLength + entryCommentLength;
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localOffset === 0xffffffff ||
      next > centralOffset + centralSize ||
      localOffset + 30 > centralOffset ||
      (flags & 1) !== 0 ||
      (compression === 0 && compressedSize !== uncompressedSize) ||
      uncompressedSize > MAX_ENTRY_BYTES
    ) {
      throw invalid("is invalid or exceeds the uncompressed size limits");
    }
    if (read32(bytes, localOffset) !== 0x04034b50)
      throw invalid("is invalid or corrupt");
    const localFlags = read16(bytes, localOffset + 6);
    const localCompression = read16(bytes, localOffset + 8);
    const localNameLength = read16(bytes, localOffset + 26);
    const localExtraLength = read16(bytes, localOffset + 28);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    if (
      localFlags !== flags ||
      localCompression !== compression ||
      dataOffset + compressedSize > centralOffset
    ) {
      throw invalid("is invalid or corrupt");
    }
    const name = decodeUtf8(
      bytes.subarray(offset + 46, offset + 46 + nameLength),
    );
    if (
      name.startsWith("/") ||
      name.includes("\\") ||
      name.split("/").some((part) => part === "..")
    ) {
      throw invalid("contains an unsafe archive path");
    }
    if (names.has(name)) throw invalid("contains duplicate archive entries");
    names.add(name);
    expectedEntries.set(name, { size: uncompressedSize, crc });
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES)
      throw invalid("exceeds the total uncompressed size limit");
    offset = next;
  }
  if (offset !== centralOffset + centralSize)
    throw invalid("is invalid or corrupt");
  return expectedEntries;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++)
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function verifyInflatedEntries(
  files: Record<string, Uint8Array>,
  expectedEntries: Map<string, { size: number; crc: number }>,
): void {
  for (const [name, { size, crc }] of expectedEntries) {
    const content = files[name];
    if (!content || content.length !== size || crc32(content) !== crc)
      throw invalid("contains an entry with inconsistent size or checksum");
  }
}

function read16(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 2 > bytes.length)
    throw invalid("is invalid or corrupt");
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function read32(bytes: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 4 > bytes.length)
    throw invalid("is invalid or corrupt");
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

export type OfficeXmlParser = (source: string) => XMLDocument;

const parseBrowserXml: OfficeXmlParser = (source) =>
  new DOMParser().parseFromString(source, "application/xml");

function parseXml(
  parse: OfficeXmlParser,
  files: Record<string, Uint8Array>,
  path: string,
): XMLDocument {
  const bytes = files[path];
  if (!bytes) throw invalid(`is missing required content (${path})`);
  let source: string;
  try {
    source = decodeUtf8(bytes);
  } catch {
    throw invalid("contains invalid UTF-8 XML");
  }
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(source))
    throw invalid("contains a forbidden DTD or entity declaration");
  if (/TargetMode\s*=\s*(["'])External\1/i.test(source))
    throw invalid("contains an external relationship");

  const parsed = parse(source);
  if (
    parsed.getElementsByTagName("parsererror").length ||
    !parsed.documentElement
  )
    throw invalid("contains malformed XML");
  return parsed;
}

function descendants(parent: Document | Element, localName: string): Element[] {
  return Array.from(parent.getElementsByTagName("*")).filter(
    (element) => element.localName === localName,
  );
}

function children(parent: Element, localName?: string): Element[] {
  return Array.from(parent.childNodes).filter(
    (node): node is Element =>
      node.nodeType === 1 &&
      (localName === undefined || (node as Element).localName === localName),
  );
}

function textOf(element: Element): string {
  if (
    element.localName === "del" ||
    element.localName === "delText" ||
    element.localName === "instrText"
  )
    return "";
  if (element.localName === "t") return element.textContent ?? "";
  if (element.localName === "tab") return "\t";
  if (element.localName === "br" || element.localName === "cr") return "\n";
  return Array.from(element.childNodes)
    .map((node) =>
      node.nodeType === 3 || node.nodeType === 4
        ? (node.nodeValue ?? "")
        : node.nodeType === 1
          ? textOf(node as Element)
          : "",
    )
    .join("");
}

function extractDocx(
  files: Record<string, Uint8Array>,
  parse: OfficeXmlParser,
): string {
  const document = parseXml(parse, files, "word/document.xml");
  const body = descendants(document, "body")[0];
  if (!body) throw invalid("has no document body");
  const output: string[] = [];
  for (const block of children(body)) {
    if (block.localName === "p") {
      const paragraph = textOf(block).trim();
      if (paragraph) output.push(paragraph);
    } else if (block.localName === "tbl") {
      for (const row of descendants(block, "tr")) {
        const cells = children(row, "tc").map((cell) => textOf(cell).trim());
        if (cells.some(Boolean)) output.push(cells.join(" | "));
      }
    }
  }
  return output.join("\n");
}

function packagePath(target: string): string {
  const normalized = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
  const parts: string[] = [];
  for (const part of normalized.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..")
      throw invalid("contains an unsafe workbook relationship");
    parts.push(part);
  }
  return parts.join("/");
}

function extractXlsx(
  files: Record<string, Uint8Array>,
  parse: OfficeXmlParser,
): string {
  const workbook = parseXml(parse, files, "xl/workbook.xml");
  const relationships = parseXml(parse, files, "xl/_rels/workbook.xml.rels");
  const relTargets = new Map(
    descendants(relationships, "Relationship").map((relationship) => [
      relationship.getAttribute("Id") ?? "",
      relationship.getAttribute("Target") ?? "",
    ]),
  );
  const sharedStrings = files["xl/sharedStrings.xml"]
    ? descendants(parseXml(parse, files, "xl/sharedStrings.xml"), "si").map(
        (item) =>
          descendants(item, "t")
            .map((text) => text.textContent ?? "")
            .join(""),
      )
    : [];
  const output: string[] = [];
  const sheets = descendants(workbook, "sheet");
  for (const sheet of sheets) {
    const name = sheet.getAttribute("name")?.trim();
    const relationId =
      sheet.getAttribute("r:id") ?? sheet.getAttribute("id") ?? "";
    const target = relTargets.get(relationId);
    if (!name || !target)
      throw invalid("has a sheet with a missing relationship");
    const sheetXml = parseXml(parse, files, packagePath(target));
    const sheetOutput: string[] = [];
    for (const cell of descendants(sheetXml, "c")) {
      const address = cell.getAttribute("r");
      if (!address) throw invalid("contains a cell without an address");
      const type = cell.getAttribute("t");
      const valueElement = children(cell, "v")[0];
      let value = valueElement?.textContent ?? "";
      if (type === "s" && value !== "") {
        const index = Number(value);
        if (
          !Number.isInteger(index) ||
          index < 0 ||
          index >= sharedStrings.length
        )
          throw invalid("contains an invalid shared string reference");
        value = sharedStrings[index];
      } else if (type === "inlineStr") {
        const inline = children(cell, "is")[0];
        value = inline
          ? descendants(inline, "t")
              .map((text) => text.textContent ?? "")
              .join("")
          : "";
      } else if (type === "b") {
        value = value === "1" ? "TRUE" : value === "0" ? "FALSE" : value;
      }
      if (value !== "") sheetOutput.push(`${address}: ${value}`);
    }
    if (sheetOutput.length) output.push(`Sheet: ${name}`, ...sheetOutput);
  }
  return output.join("\n");
}

export function extractOfficeDocumentText(
  bytes: Uint8Array,
  extension: ".docx" | ".xlsx",
  parse = parseBrowserXml,
): string {
  if (!bytes.length) throw invalid("is empty");
  const expectedEntries = preflightZip(bytes);

  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
    verifyInflatedEntries(files, expectedEntries);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Office document "))
      throw error;
    throw invalid("is invalid or corrupt");
  }
  let output: string;
  try {
    output =
      extension === ".docx"
        ? extractDocx(files, parse)
        : extractXlsx(files, parse);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Office document "))
      throw error;
    throw invalid("could not be parsed safely");
  }
  if (!output.trim()) throw invalid("contains no extractable text");
  if (output.length > MAX_OUTPUT_CHARACTERS)
    throw invalid("text exceeds the 100,000 character output limit");
  return output;
}
