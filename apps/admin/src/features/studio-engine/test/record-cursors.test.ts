import { afterEach, expect, it, vi } from "vitest";
import { dataProvider } from "../api";
import { setStudioRuntime } from "../runtime";
afterEach(() => setStudioRuntime({ embedded: false }));
const params = (page: number, q = "") => ({
  pagination: { page, perPage: 25 },
  sort: { field: "updated_at", order: "DESC" },
  filter: { q },
});
it("uses the server cursor for a subsequent page and isolates filters", async () => {
  const transport = vi.fn(async () =>
    Response.json({ data: [], total: 100, nextCursor: "next-position" }),
  );
  setStudioRuntime({ embedded: true, tenantId: 5, transport });
  await dataProvider.getList("items", params(1));
  await dataProvider.getList("items", params(2));
  expect(
    new URL(
      transport.mock.calls.at(-1)![0] as string,
      "http://localhost",
    ).searchParams.get("cursor"),
  ).toBe("next-position");
  await dataProvider.getList("items", params(2, "different"));
  expect(
    new URL(
      transport.mock.calls.at(-1)![0] as string,
      "http://localhost",
    ).searchParams.has("cursor"),
  ).toBe(false);
});
it("retries a filtered stale checkpoint on the same page when results shrink", async () => {
  const requests: URL[] = [];
  const transport = vi.fn(async (path: string) => {
    const url = new URL(path, "http://localhost");
    requests.push(url);
    if (url.searchParams.has("cursor"))
      return Response.json(
        { error: "The page checkpoint is stale" },
        { status: 422 },
      );
    return url.searchParams.get("page") === "1"
      ? Response.json({
          data: [{ id: "1" }],
          total: 100,
          nextCursor: "old-position",
        })
      : Response.json({ data: [], total: 10 });
  });
  setStudioRuntime({ embedded: true, tenantId: 6, transport });
  await dataProvider.getList("items", params(1, "Ana"));
  await expect(
    dataProvider.getList("items", params(2, "Ana")),
  ).resolves.toMatchObject({ data: [], total: 10 });
  expect(
    requests.map((url) => ({
      page: url.searchParams.get("page"),
      q: url.searchParams.get("q"),
      cursor: url.searchParams.get("cursor"),
    })),
  ).toEqual([
    { page: "1", q: "Ana", cursor: null },
    { page: "2", q: "Ana", cursor: "old-position" },
    { page: "2", q: "Ana", cursor: null },
  ]);
});

it.each(["savia:session-cleared", "savia:principal-changed"])(
  "clears navigation hints on %s",
  async (event) => {
    const transport = vi.fn(async (_path: string) =>
      Response.json({ data: [], total: 100, nextCursor: "old-session" }),
    );
    setStudioRuntime({ embedded: true, tenantId: 8, transport });
    await dataProvider.getList("items", params(1));
    window.dispatchEvent(new Event(event));
    await dataProvider.getList("items", params(2));
    expect(
      new URL(
        transport.mock.calls.at(-1)![0],
        "http://localhost",
      ).searchParams.has("cursor"),
    ).toBe(false);
  },
);
