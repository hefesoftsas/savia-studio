import "fake-indexeddb/auto";
import Dexie from "dexie";
import type { AuthSession } from "@/auth/auth-session";
import { expect, it } from "vitest";
import {
  clearSessionCache,
  createLocalSession,
  readWorkspaceMetadata,
  removeWorkspaceMetadata,
  writeWorkspaceMetadata,
} from "./session";

function previousClient() {
  const db = new Dexie("savia-workspaces");
  db.version(1).stores({ profiles: "environment", metadata: "key" });
  return db;
}

it("shares the existing stores and revocation markers with a previous client", async () => {
  const previous = previousClient();
  try {
    await previous.open();
    expect(previous.backendDB().version).toBe(10);
    const profile = {
      environment: "legacy",
      revocationId: "previous",
      identity: { id: "old-user" },
      permissions: { memberships: [] },
      expiresAt: Date.now() + 60_000,
    };
    await previous.table("profiles").put(profile);
    const offline = async () => {
      throw new TypeError("Failed to fetch");
    };
    const session = createLocalSession(
      { getIdentity: offline, checkSession: offline } as unknown as AuthSession,
      "legacy",
    );
    await expect(session.getIdentity()).resolves.toEqual(profile.identity);
    await previous
      .table("metadata")
      .put({ key: "legacy:contacts", value: ["name"] });
    await previous
      .table("metadata")
      .put({ key: "legacy-other:contacts", value: ["phone"] });
    await expect(readWorkspaceMetadata("legacy:contacts")).resolves.toEqual([
      "name",
    ]);
    await writeWorkspaceMetadata("legacy:contacts", ["email"]);
    expect(await previous.table("metadata").get("legacy:contacts")).toEqual({
      key: "legacy:contacts",
      value: ["email"],
    });
    await removeWorkspaceMetadata("legacy:");
    expect(
      await previous.table("metadata").get("legacy:contacts"),
    ).toBeUndefined();
    expect(
      await previous.table("metadata").get("legacy-other:contacts"),
    ).toBeDefined();
    await clearSessionCache("legacy", "stale");
    expect(await previous.table("profiles").get("legacy")).toEqual(profile);
    await clearSessionCache("legacy", "previous");
    await expect(session.getIdentity()).rejects.toThrow(
      "Conecta para verificar",
    );
    const marker = await previous.table("profiles").get("legacy");
    expect(marker.revocationId).not.toBe("previous");
    expect(marker).toEqual({
      environment: "legacy",
      revocationId: expect.any(String),
    });
  } finally {
    previous.close();
  }
});
