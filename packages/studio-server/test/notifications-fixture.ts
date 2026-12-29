import { migrationStatements } from "./migration-statements";
import { createStudioPlatform } from "./platform";
import { readFileSync, readdirSync } from "node:fs";

export async function notificationFixture() {
  const platform = await createStudioPlatform();
  for (const name of readdirSync("migrations")
    .filter((n) => n.endsWith(".sql"))
    .sort()) {
    for (const sql of migrationStatements(
      readFileSync(`migrations/${name}`, "utf8"),
    ))
      await platform.env.DB.prepare(sql).run();
  }
  return { db: platform.env.DB, dispose: () => platform.dispose() };
}
