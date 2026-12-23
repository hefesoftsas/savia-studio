import { strToU8, zipSync } from "fflate";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

export type DocumentFormat = "docx" | "pdf" | "txt";
export const documentMime = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
  txt: "text/plain",
};
export interface DocumentOptions {
  /** Base filename, with or without extension. */
  name: string;
  body: string;
  format: DocumentFormat;
  /** Use the first heading as title if present instead of the file name. */
  useFirstHeading?: boolean;
  brand?: string;
  section?: string;
  footer?: string;
}
type Labels = Required<Pick<DocumentOptions, "brand" | "section" | "footer">>;
type Block = {
  list?: boolean;
  note?: boolean;
  size: number;
  heading: boolean;
  text: string;
};
function blocks(
  title: string,
  body: string,
  useFirstHeading: boolean,
): Block[] {
  const rows = body
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, "    ")
    .split("\n")
    .map((line) => {
      const list = /^\s*(?:[-*+] |\d+[.)] )/.test(line);
      const note = /^>\s/.test(line);
      const heading =
        /^#{1,6}\s+/.test(line) || /^\*\*[^*]+\*\*\s*$/.test(line);
      const text = line
        .replace(/^>\s/, "")
        .replace(/^#{1,6}\s+/, "")
        .replace(/^(\s*)[-*+]\s+/, "$1• ")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1 ($2)");
      return { size: heading ? 15 : 11, heading, text, list, note };
    });
  const first = rows.find((row) => row.text.trim());
  if (first?.heading && (first.text === title || useFirstHeading)) {
    title = first.text;
    rows.splice(rows.indexOf(first), 1);
  }
  return [
    { size: 24, heading: true, text: title },
    ...rows.filter((row) => row.text.trim()),
  ];
}
function xml(text: string) {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
function word(rows: Block[], labels: Labels) {
  const ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const rel =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const font = (text: string, size: number, color: string, bold = false) =>
    `<w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>${bold ? "<w:b/>" : ""}<w:color w:val="${color}"/><w:sz w:val="${size * 2}"/></w:rPr><w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
  const rule = (edge: string, color: string, sz: number) =>
    `<w:pBdr><w:${edge} w:val="single" w:sz="${sz}" w:space="8" w:color="${color}"/></w:pBdr>`;
  const tabs = '<w:tabs><w:tab w:val="right" w:pos="9600"/></w:tabs>';
  const tab = "<w:r><w:tab/></w:r>";
  const header = `<w:hdr xmlns:w="${ns}"><w:p><w:pPr>${rule("bottom", "158467", 14)}${tabs}</w:pPr>${font(labels.brand, 10, "096650", true)}${tab}${font(labels.section, 9, "536B70")}</w:p></w:hdr>`;
  const footer = `<w:ftr xmlns:w="${ns}"><w:p><w:pPr>${rule("top", "BCD4CE", 5)}${tabs}</w:pPr>${font(labels.footer, 9, "4A6464")}${tab}${font("Página ", 9, "4A6464")}<w:fldSimple w:instr="PAGE"/>${font(" de ", 9, "4A6464")}<w:fldSimple w:instr="NUMPAGES"/></w:p></w:ftr>`;
  const paragraphs = rows
    .map(({ size, heading, text, list, note }, i) => {
      const color = i === 0 ? "133640" : heading ? "076C53" : "243C43";
      const runs = text
        .split(/(\[[^\]]{1,85}\])/)
        .map((t, j) =>
          font(t, size, j % 2 ? "875514" : color, heading || !!(j % 2)),
        )
        .join("");
      return `<w:p><w:pPr>${heading ? "<w:keepNext/>" : ""}<w:widowControl/>${note ? rule("left", "148568", 16) : ""}${note ? '<w:shd w:fill="EFF8F5"/>' : ""}<w:spacing w:before="${heading && i ? 210 : 0}" w:after="${i ? 125 : 230}" w:line="300" w:lineRule="auto"/>${list ? '<w:ind w:left="360" w:hanging="360"/>' : note ? '<w:ind w:left="260"/>' : ""}${heading ? '<w:outlineLvl w:val="0"/>' : ""}</w:pPr>${runs}</w:p>`;
    })
    .join("");
  const date = new Date(2000, 0, 1);
  return zipSync(
    {
      "[Content_Types].xml": strToU8(
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>',
      ),
      "_rels/.rels": strToU8(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      ),
      "word/header1.xml": strToU8(header),
      "word/footer1.xml": strToU8(footer),
      "word/_rels/document.xml.rels": strToU8(
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/header" Target="header1.xml"/><Relationship Id="rId2" Type="${rel}/footer" Target="footer1.xml"/></Relationships>`,
      ),
      "word/document.xml": strToU8(
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>' +
          paragraphs +
          '<w:sectPr><w:headerReference w:type="default" r:id="rId1"/><w:footerReference w:type="default" r:id="rId2"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:header="620" w:footer="620" w:top="1560" w:bottom="1480" w:left="1320" w:right="1320"/></w:sectPr></w:body></w:document>',
      ),
    },
    { mtime: date },
  );
}
async function pdf(rows: Block[], labels: Labels) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setTitle(rows[0].text);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const supported = new Set(regular.getCharacterSet());
  const green = rgb(0.07, 0.34, 0.27);
  const ink = rgb(0.12, 0.16, 0.18);
  let page = doc.addPage([612, 792]),
    y = 697;
  for (const row of rows) {
    const { heading, size } = row;
    const indent = row.list || row.note ? 18 : 0;
    const measure = 480 - indent;
    if (heading && row !== rows[0]) y -= 10;
    const font = heading ? bold : regular;
    const text = row.text
      .replace(/\u202f/g, " ")
      .replace(/→/g, "->")
      .replace(/−/g, "-");
    for (const c of text)
      if (!supported.has(c.codePointAt(0)!)) throw new Error("PDF_CHARACTER");
    const lines: string[] = [];
    let line = "",
      used = 0;
    for (const part of text.match(/\S+|\s+/gu) ?? []) {
      const width = font.widthOfTextAtSize(part, size);
      if (used + width > measure && line) {
        lines.push(line.trimEnd());
        line = "";
        used = 0;
        if (!part.trim()) continue;
      }
      if (width <= measure) {
        line += part;
        used += width;
        continue;
      }
      for (const ch of part) {
        const w = font.widthOfTextAtSize(ch, size);
        if (used + w > measure) {
          lines.push(line);
          line = "";
          used = 0;
        }
        line += ch;
        used += w;
      }
    }
    lines.push(line);
    if (heading && y < Math.min(650, 110 + lines.length * (size + 6))) {
      page = doc.addPage([612, 792]);
      y = 697;
    }
    for (const [idx, current] of lines.entries()) {
      if (y < 76) {
        page = doc.addPage([612, 792]);
        y = 697;
      }
      if (row.note) {
        page.drawRectangle({
          x: 66,
          y: y - 5,
          width: 480,
          height: size + 6,
          color: rgb(0.93, 0.97, 0.95),
        });
        page.drawRectangle({
          x: 66,
          y: y - 5,
          width: 2,
          height: size + 6,
          color: green,
        });
      }
      let x = 66 + (idx || row.note ? indent : 0);
      for (const [j, part] of current.split(/(\[[^\]]{1,85}\])/).entries()) {
        if (!part) continue;
        page.drawText(part, {
          x,
          y,
          font,
          size,
          color:
            j % 2
              ? rgb(0.53, 0.33, 0.08)
              : heading && row !== rows[0]
                ? green
                : ink,
        });
        x += font.widthOfTextAtSize(part, size);
      }
      y -= size + 6;
    }
    y -= heading ? 8 : 5;
  }
  for (const label of Object.values(labels)) {
    for (const char of label)
      if (!supported.has(char.codePointAt(0)!)) throw Error("PDF_CHARACTER");
  }
  if (
    bold.widthOfTextAtSize(labels.brand, 10) +
      regular.widthOfTextAtSize(labels.section, 9) >
      460 ||
    regular.widthOfTextAtSize(labels.footer, 9) > 365
  )
    throw Error("LABEL");
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    p.drawText(labels.brand, {
      x: 66,
      y: 750,
      size: 10,
      font: bold,
      color: green,
    });
    p.drawText(labels.section, {
      x: 546 - regular.widthOfTextAtSize(labels.section, 9),
      y: 750,
      size: 9,
      font: regular,
      color: ink,
    });
    p.drawLine({
      start: { x: 66, y: 737 },
      end: { x: 546, y: 737 },
      thickness: 1.6,
      color: green,
    });
    p.drawText(labels.footer, {
      x: 66,
      y: 30,
      size: 9,
      font: regular,
      color: ink,
    });
    p.drawLine({
      start: { x: 66, y: 48 },
      end: { x: 546, y: 48 },
      thickness: 0.5,
      color: rgb(0.8, 0.85, 0.83),
    });
    p.drawText("Página " + (i + 1) + " de " + pages.length, {
      x:
        546 -
        regular.widthOfTextAtSize(
          "Página " + (i + 1) + " de " + pages.length,
          9,
        ),
      y: 30,
      size: 9,
      font: regular,
      color: ink,
    });
  });
  return doc.save();
}
export async function createDocument({
  name,
  body,
  format,
  useFirstHeading = false,
  brand = "Savia",
  section = "",
  footer = "",
}: DocumentOptions): Promise<File> {
  if (!Object.hasOwn(documentMime, format)) throw Error("FORMAT");
  const title = name
    .trim()
    .replace(/\.(docx|pdf|txt)$/i, "")
    .trim()
    .normalize("NFC");
  if (!title) throw Error("NAME");
  const filename = title.replace(/[\\/:*?"<>|\x00-\x1f]/g, "-") + "." + format;
  if (format === "txt")
    return new File([body], filename, { type: documentMime.txt });
  const labels = { brand, section, footer };
  for (const label of Object.values(labels)) {
    if (/[\u0000-\u001f]/.test(label) || label.length > 100)
      throw Error("LABEL");
  }
  const rows = blocks(title, body, useFirstHeading);
  const bytes =
    format === "docx" ? word(rows, labels) : await pdf(rows, labels);
  return new File([new Uint8Array(bytes)], filename, {
    type: documentMime[format],
  });
}

/** Call directly on click. The loader runs only after the host opens its isolated viewer. */
export async function openDocumentPreview(
  source: File | (() => File | Promise<File>),
): Promise<boolean> {
  if (
    typeof window === "undefined" ||
    window.parent === window ||
    typeof MessageChannel === "undefined"
  )
    return false;
  const { port1, port2 } = new MessageChannel();
  try {
    const opened = await new Promise<boolean>((resolve) => {
      const timeout = setTimeout(() => resolve(false), 3000);
      port1.onmessage = ({ data }) => {
        clearTimeout(timeout);
        resolve(data === true);
      };
      window.parent.postMessage({ ns: "savia-office-read-v1" }, "*", [port2]);
    });
    if (!opened) return false;
    const file = typeof source === "function" ? await source() : source;
    if (
      !(file instanceof File) ||
      !file.size ||
      file.size > 4 * 1024 * 1024 ||
      !/\.(docx|pdf)$/i.test(file.name)
    ) {
      throw new Error("La vista previa admite DOCX y PDF de hasta 4 MiB.");
    }
    port1.postMessage(file);
    return true;
  } catch (error) {
    port1.postMessage(null);
    throw error;
  } finally {
    port1.close();
  }
}
