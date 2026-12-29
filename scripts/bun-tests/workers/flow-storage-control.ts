// Test-only access to real Durable Object storage in workerd.
import {
  decodeKvValue,
  encodeKvValue,
  exportSqlPage,
  exportWorkflowBackupPage,
  restoreSqlPage,
  restoreWorkflowBackupPage,
} from "../../../apps/flows/api/src/services/durable-backup";

export async function flowStorageControl(
  request: Request,
  storage: DurableObjectStorage,
) {
  try {
    const input = (await request.json()) as any;
    let result: unknown;
    switch (input.action) {
      case "sql":
        result = input.statements.map(({ query, values = [], rows }: any) => {
          const args = values.map((value: any) =>
            value && typeof value === "object" && "$blob" in value
              ? new Uint8Array(value.$blob).buffer
              : value,
          );
          const cursor = storage.sql.exec(query, ...args);
          return rows ? cursor.toArray() : null;
        });
        break;
      case "put":
        for (const [key, value] of input.entries)
          await storage.put(key, decodeKvValue(value));
        result = true;
        break;
      case "get":
        result = encodeKvValue(await storage.get(input.key));
        break;
      case "export-sql":
        result = exportSqlPage(storage.sql, input.cursor);
        break;
      case "export-workflow":
        result = await exportWorkflowBackupPage(storage, input.cursor);
        break;
      case "restore-sql":
        for (const operation of input.operations)
          restoreSqlPage(
            storage,
            operation.page,
            operation.first,
            operation.last,
            operation.checkpoint,
          );
        result = true;
        break;
      case "restore-workflow":
        for (const { page, checkpoint } of input.operations)
          restoreWorkflowBackupPage(storage, page, checkpoint);
        result = true;
        break;
      default:
        throw new Error("Unknown storage test action");
    }
    return Response.json({ result });
  } catch (error) {
    return Response.json({
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
