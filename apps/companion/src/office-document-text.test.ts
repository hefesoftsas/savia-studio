import { zipSync } from "fflate";
// @ts-expect-error jsdom does not publish declarations in this workspace.
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it } from "vitest";
import { extractOfficeDocumentText } from "./office-document-text";

const encoder = new TextEncoder();
const xml = (text: string) => encoder.encode(text);
const asDocument = (entries: Record<string, string>) =>
  zipSync(
    Object.fromEntries(
      Object.entries(entries).map(([name, value]) => [name, xml(value)]),
    ),
  );

const parser = new JSDOM("");
const previousParser = globalThis.DOMParser;
afterEach(() => {
  if (previousParser) globalThis.DOMParser = previousParser;
  else Reflect.deleteProperty(globalThis, "DOMParser");
});

describe("extractOfficeDocumentText", () => {
  it("preserves DOCX paragraphs, tabs, and table rows in document order", () => {
    Reflect.set(globalThis, "DOMParser", parser.window.DOMParser);
    const docx = asDocument({
      "word/document.xml": `<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>Opening</w:t></w:r><w:r><w:tab/><w:t>note</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Item</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Count</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>Apples</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>3</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:t>Closing</w:t></w:r></w:p></w:body></w:document>`,
    });

    expect(extractOfficeDocumentText(docx, ".docx")).toBe(
      "Opening\tnote\nItem | Count\nApples | 3\nClosing",
    );
  });

  it("labels XLSX sheets and cells and uses cached shared, inline, and formula values", () => {
    Reflect.set(globalThis, "DOMParser", parser.window.DOMParser);
    const xlsx = asDocument({
      "xl/workbook.xml": `<workbook xmlns="urn:main" xmlns:r="urn:rel"><sheets><sheet name="Sales &amp; Ops" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
      "xl/sharedStrings.xml": `<sst><si><t>Quarter</t></si><si><r><t>North </t></r><r><t>Region</t></r></si></sst>`,
      "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>FY 2026</t></is></c></row><row><c r="A2" t="s"><v>1</v></c><c r="B2"><f>SUM(B1:B1)</f><v>42</v></c></row></sheetData></worksheet>`,
    });

    expect(extractOfficeDocumentText(xlsx, ".xlsx")).toBe(
      "Sheet: Sales & Ops\nA1: Quarter\nB1: FY 2026\nA2: North Region\nB2: 42",
    );
  });

  it("omits deleted Word revisions and field instructions", () => {
    Reflect.set(globalThis, "DOMParser", parser.window.DOMParser);
    const docx = asDocument({
      "word/document.xml": `<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:instrText>PAGE</w:instrText><w:t>1</w:t></w:r><w:del><w:r><w:delText>removed</w:delText></w:r></w:del></w:p></w:body></w:document>`,
    });

    expect(extractOfficeDocumentText(docx, ".docx")).toBe("1");
  });

  it("rejects XLSX workbooks that contain sheet labels but no cell values", () => {
    Reflect.set(globalThis, "DOMParser", parser.window.DOMParser);
    const xlsx = asDocument({
      "xl/workbook.xml": `<workbook xmlns:r="urn:rel"><sheets><sheet name="Empty" r:id="rId1"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
      "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row><c r="A1"/></row></sheetData></worksheet>`,
    });

    expect(() => extractOfficeDocumentText(xlsx, ".xlsx")).toThrow(
      /no extractable text/i,
    );
  });

  it("rejects invalid, empty, DTD-bearing, and oversized Office archives", () => {
    Reflect.set(globalThis, "DOMParser", parser.window.DOMParser);
    expect(() => extractOfficeDocumentText(new Uint8Array(), ".docx")).toThrow(
      /empty/i,
    );
    expect(() =>
      extractOfficeDocumentText(new Uint8Array([1, 2, 3]), ".docx"),
    ).toThrow(/invalid/i);

    const wrongChecksum = asDocument({
      "word/document.xml": `<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>Visible</w:t></w:r></w:p></w:body></w:document>`,
    });
    const corruptedChecksum = wrongChecksum.slice();
    for (let offset = 0; offset + 46 < corruptedChecksum.length; offset++) {
      if (
        corruptedChecksum[offset] === 0x50 &&
        corruptedChecksum[offset + 1] === 0x4b &&
        corruptedChecksum[offset + 2] === 0x01 &&
        corruptedChecksum[offset + 3] === 0x02
      ) {
        corruptedChecksum[offset + 16] ^= 0xff;
        break;
      }
    }
    expect(() => extractOfficeDocumentText(corruptedChecksum, ".docx")).toThrow(
      /checksum/i,
    );

    const dtd = asDocument({
      "word/document.xml": `<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>&e;</w:t></w:r></w:p></w:body></w:document>`,
    });
    expect(() => extractOfficeDocumentText(dtd, ".docx")).toThrow(
      /DTD|entity/i,
    );

    const tooLarge = asDocument({
      "word/document.xml": `<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>${"x".repeat(100_001)}</w:t></w:r></w:p></w:body></w:document>`,
    });
    expect(() => extractOfficeDocumentText(tooLarge, ".docx")).toThrow(
      /100,000|100000|output/i,
    );

    const tooManyEntries = zipSync(
      Object.fromEntries(
        Array.from({ length: 129 }, (_, index) => [
          `extra/${index}.txt`,
          xml("x"),
        ]),
      ),
    );
    expect(() => extractOfficeDocumentText(tooManyEntries, ".docx")).toThrow(
      /entry limits/i,
    );

    const tooLargeEntry = asDocument({
      "word/document.xml": `<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>${"x".repeat(
        8 * 1024 * 1024 + 1,
      )}</w:t></w:r></w:p></w:body></w:document>`,
    });
    expect(() => extractOfficeDocumentText(tooLargeEntry, ".docx")).toThrow(
      /uncompressed size limits/i,
    );
  });
});
