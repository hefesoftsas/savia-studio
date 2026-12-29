import { decodeD1, encodeD1 } from "./d1-wire";

// Capture Bun's fetch before tests install provider mocks.
const localFetch = globalThis.fetch.bind(globalThis);
const definition = Symbol("D1 statement");
type Statement = { query: string; values: unknown[] };

export function localD1(url: string, binding: string) {
  function database(session?: string) {
    let bookmark = session;
    async function request(method: string, data: object) {
      const response = await localFetch(new URL("/__savia_test/d1", url), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          encodeD1({ binding, method, session: bookmark, ...data }),
        ),
      });
      if (!response.ok)
        throw new Error(`D1 test transport failed: ${response.status}`);
      const body = decodeD1(await response.json());
      if (body.error !== undefined) throw new Error(body.error);
      if (body.bookmark) bookmark = body.bookmark;
      return body.result;
    }
    function prepare(query: string, values: unknown[] = []) {
      const statement = { query, values } satisfies Statement;
      return {
        [definition]: statement,
        bind: (...next: unknown[]) => prepare(query, next),
        first: (...args: unknown[]) => request("first", { statement, args }),
        all: (...args: unknown[]) => request("all", { statement, args }),
        run: (...args: unknown[]) => request("run", { statement, args }),
        raw: (...args: unknown[]) => request("raw", { statement, args }),
      };
    }
    return {
      prepare,
      batch: (statements: any[]) =>
        request("batch", {
          statements: statements.map((statement) => {
            if (!statement?.[definition])
              throw new TypeError("Expected a D1 prepared statement");
            return statement[definition];
          }),
        }),
      exec: (query: string) => request("exec", { query }),
      dump: () => request("dump", {}),
      withSession: (constraint = "first-unconstrained") => database(constraint),
      getBookmark: () => bookmark ?? null,
    };
  }
  return database();
}
