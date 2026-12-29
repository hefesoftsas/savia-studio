import { env } from "cloudflare:workers";
import { decodeD1, encodeD1 } from "./d1-wire";

/** Execute the requested operation against a real workerd D1 binding. */
export async function d1Control(request: Request) {
  try {
    const input = decodeD1(await request.json());
    const binding = (env as any)[input.binding];
    if (!binding || typeof binding.prepare !== "function")
      throw new Error("Unknown D1 test binding");
    const db = input.session ? binding.withSession(input.session) : binding;
    const prepare = ({
      query,
      values = [],
    }: {
      query: string;
      values?: unknown[];
    }) => {
      const statement = db.prepare(query);
      return values.length ? statement.bind(...values) : statement;
    };
    let result;
    if (input.method === "batch")
      result = await db.batch(input.statements.map(prepare));
    else if (input.method === "exec") result = await db.exec(input.query);
    else if (input.method === "dump") result = await db.dump();
    else if (["first", "all", "run", "raw"].includes(input.method))
      result = await prepare(input.statement)[input.method](
        ...(input.args ?? []),
      );
    else throw new Error("Unknown D1 test operation");
    return Response.json({
      result: encodeD1(result),
      bookmark: input.session ? db.getBookmark() : undefined,
    });
  } catch (error) {
    return Response.json({
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
