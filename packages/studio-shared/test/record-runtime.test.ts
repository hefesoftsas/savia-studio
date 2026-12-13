import { expect, it } from "vitest";
import * as metadata from "../src/metadata";
import * as runtime from "../src/record-runtime";
import { validateRecord } from "../src/record-validation";
import { recordsCsvFilename } from "../src/records-csv-filename";
import * as csv from "../src/records-csv-export";

it("keeps the designer and lightweight record entry points in sync", () => {
  const { contactFieldFormats: _internal, ...publicHelpers } = runtime;
  for (const [name, helper] of Object.entries(publicHelpers)) {
    expect(metadata[name as keyof typeof metadata], name).toBe(helper);
  }
  expect(metadata.validateRecord).toBe(validateRecord);
  expect(csv.recordsCsvFilename).toBe(recordsCsvFilename);
});
