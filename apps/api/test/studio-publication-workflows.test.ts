import { it } from "vitest";
import { checkPublicationWorkflows } from "../../../packages/studio-server/test/publication-workflows";
import { createAccessFixture } from "./access-control-fixtures";

it("isolates schema changes from hosted D1 workflow and collection events", async () => {
  const { db } = await createAccessFixture();
  await checkPublicationWorkflows(db, true);
});
