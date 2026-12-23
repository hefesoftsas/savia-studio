// @vitest-environment node
import { expect, it } from "vitest";
import { unzipSync, strFromU8 } from "fflate";
import { PDFDocument } from "pdf-lib";
import { createDocument, openDocumentPreview } from "../src/documents";

const opts = { name: "Informe", body: "## Entregas\n\n- Confirmar fecha", brand: "Compras", section: "Ofertas", footer: "Revisión" };

it("generates a plugin-specific Word file", async () => {
  const file = await createDocument({...opts, format: "docx"});
  expect(file.name).toBe("Informe.docx");
  const zip = unzipSync(new Uint8Array(await file.arrayBuffer()));
  const xml = Object.values(zip).map(x => strFromU8(x)).join("");
  for (const s of ["Compras", "Ofertas", "Revisión", "Confirmar fecha"]) expect(xml).toContain(s);
  expect(xml).not.toContain("LaborApp");
});

it("paginates long PDF reports", async () => {
  const file = await createDocument({...opts, format: "pdf", body: opts.body.repeat(100)});
  expect((await PDFDocument.load(await file.arrayBuffer())).getPageCount()).toBeGreaterThan(1);
});

it("does not read a file outside the host", async () => {
  expect(await openDocumentPreview(() => { throw Error("unexpected read"); })).toBe(false);
});
