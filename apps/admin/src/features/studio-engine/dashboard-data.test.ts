import { describe, it, expect, vi } from "vitest";
import { dataset, scoped, sources, canExport } from "./dashboard-data";
import type { ApiClient } from "@/api/api-client";
import type { DashboardWidget } from "@savia/studio-shared/dashboard-layout";
const source = {
  id: "collection:policies",
  label: "Policies",
  fields: ["agency", "amount"],
};
const widget = {
  dimension: "agency",
  filterField: "agency",
  measure: "amount",
  secondary: "",
} as DashboardWidget;
describe("dashboard sources", () => {
  it("projects only scalar fields in the authorized catalog", () => {
    const data = dataset(
      [
        { agency: "A", amount: 15, internal: "hidden" },
        { agency: "B", amount: 16 },
      ],
      source,
    );
    expect(scoped(data, widget, "A")).toEqual([{ agency: "A", amount: 15 }]);
    expect(scoped(data, widget, "C")).toEqual([]);
    expect(() =>
      scoped(data, { ...widget, dimension: "missing" }, ""),
    ).toThrow();
    expect(canExport({ ...source, exportFields: ["agency"] }, widget)).toBe(
      false,
    );
    expect(canExport({ ...source, exportFields: [] }, widget)).toBe(false);
  });
  it("does not silently render a partial saved question", () => {
    const card = { ...source, id: "metabase:55" };
    expect(() => dataset([{ total_filas: 2 }], card)).toThrow();
    expect(() => dataset(Array(5001).fill({}), card)).toThrow();
    expect(
      dataset([{ total_filas: 1, importe: 40, nested: {} }], card).fields,
    ).toEqual(["importe"]);
  });
  it("checks pagination consistency, identity and response limits", async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ id: 1 }], total: 2 })
      .mockResolvedValueOnce({ data: [{ id: 1 }], total: 2 });
    const api = sources({ get } as unknown as ApiClient, "/v1/studio/1");
    await expect(
      api.read(source, new AbortController().signal),
    ).rejects.toThrow();
    get.mockResolvedValueOnce({ data: [{ id: 1 }], total: 5001 });
    await expect(
      api.read(source, new AbortController().signal),
    ).rejects.toThrow();
  });
  it("uses the current tenant's stored connection without exposing credentials", async () => {
    const request = vi.fn().mockResolvedValue({
      data: { output: { status: 200, data: [{ value: 1 }] } },
    });
    const api = sources({ request } as unknown as ApiClient, "/v1/studio/9");
    const data = await api.read(
      { ...source, id: "metabase:49" },
      new AbortController().signal,
    );
    expect(data.rows).toEqual([{ value: 1 }]);
    expect(request.mock.calls[0][0]).toBe(
      "/v1/studio/9/api/extensions/custom.bi-metabase/actions/query",
    );
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
      connectionId: "metabase",
      input: { cardId: 49, parameters: [] },
    });
  });
});
