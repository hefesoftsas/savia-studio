import { dialectFor } from "@savia/db/dialect";
import type { Hono } from "hono";
import { z } from "zod";
import { fail, type Env } from "./context";
import { guard } from "./services";
import { disabledSolutionObjects } from "./solution-state";
import {
  normalizeMenuLayout,
  reconcileMenuLayout,
  screenMenuLayoutSchema,
  screenNamesFromLayout,
  type ScreenMenuLayout,
} from "@savia/studio-shared/screen-menu-layout";
import { reorderScreens, type ReorderScreenRow } from "./schema";

type StoredMenuState = {
  menu_layout: string | null;
};

type MenuLayoutSnapshot = {
  raw: string | null;
  activeNames: string[];
  objects: ReorderScreenRow[];
  disabledNames: Set<string>;
};

function parseStoredMenuLayout(raw: string | null): ScreenMenuLayout | null {
  if (!raw) return null;
  try {
    return normalizeMenuLayout(JSON.parse(raw));
  } catch {
    return null;
  }
}

async function menuRevision(raw: string | null, activeNames: string[]) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify({ raw, activeNames })),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function readStoredMenuLayout(db: D1Database, tenant: string) {
  const setting = await db
    .prepare("SELECT menu_layout FROM studio_settings WHERE tenant_id=?")
    .bind(tenant)
    .first<StoredMenuState>();
  return setting?.menu_layout ?? null;
}

async function readMenuLayoutSnapshot(
  db: D1Database,
  tenant: string,
): Promise<MenuLayoutSnapshot> {
  const raw = await readStoredMenuLayout(db, tenant);
  const { results: objects } = await db
    .prepare("SELECT * FROM studio_objects WHERE tenant_id=?")
    .bind(tenant)
    .all<ReorderScreenRow>();
  const disabledNames = await disabledSolutionObjects(db, tenant);
  const activeNames = objects
    .filter((row) => {
      if (disabledNames.has(row.name)) return false;
      try {
        const config = JSON.parse(row.config) as {
          studio?: { screen?: { hidden?: boolean } };
        };
        return !config.studio?.screen?.hidden;
      } catch {
        return true;
      }
    })
    .map((row) => row.name)
    .sort();
  return { raw, activeNames, objects, disabledNames };
}

function menuStateGuard(db: D1Database, tenant: string, raw: string | null) {
  return guard(
    db,
    "SELECT COALESCE((SELECT menu_layout FROM studio_settings WHERE tenant_id=?), '')=?",
    [tenant, raw ?? ""],
  );
}

function menuLayoutWrite(db: D1Database, tenant: string, raw: string) {
  return db
    .prepare(
      `INSERT INTO studio_settings (tenant_id, menu_layout, updated_at)
       VALUES (?, ?, ${dialectFor(db).utcNow()})
       ON CONFLICT(tenant_id) DO UPDATE SET
         menu_layout=excluded.menu_layout,
         updated_at=excluded.updated_at`,
    )
    .bind(tenant, raw);
}

export async function getMenuLayoutSnapshot(
  db: D1Database,
  tenant: string,
  observedActiveNames?: string[],
) {
  const { raw, activeNames } = observedActiveNames
    ? {
        raw: await readStoredMenuLayout(db, tenant),
        activeNames: [...observedActiveNames].sort(),
      }
    : await readMenuLayoutSnapshot(db, tenant);
  const stored = parseStoredMenuLayout(raw);
  const reconciled = reconcileMenuLayout(stored, activeNames);
  return {
    data: reconciled.blocks.length || stored ? reconciled : null,
    revision: await menuRevision(raw, activeNames),
  };
}

const reorderBodySchema = z.union([
  z.object({ names: z.array(z.string().min(1)).min(1) }),
  z.object({
    layout: screenMenuLayoutSchema,
    expectedRevision: z.string().min(1).optional(),
  }),
]);

async function applyMenuLayout(
  db: D1Database,
  tenant: string,
  layout: ScreenMenuLayout,
  expectedRevision?: string,
) {
  const snapshot = await readMenuLayoutSnapshot(db, tenant);
  if (
    expectedRevision !== undefined &&
    expectedRevision !==
      (await menuRevision(snapshot.raw, snapshot.activeNames))
  )
    return fail("El menú cambió; recarga antes de guardar.", 409);
  const reconciled = reconcileMenuLayout(layout, snapshot.activeNames);
  const storedLayout = screenMenuLayoutSchema.parse(reconciled);
  const raw = JSON.stringify(storedLayout);
  const state = menuStateGuard(db, tenant, snapshot.raw);
  const names = screenNamesFromLayout(reconciled);
  await reorderScreens(db, tenant, names, {
    snapshot: snapshot.objects,
    disabledNames: snapshot.disabledNames,
    guards: [state.start],
    statements: snapshot.raw === raw ? [] : [menuLayoutWrite(db, tenant, raw)],
    guardEnds: [state.end],
  });
  return {
    layout: storedLayout,
    revision: await menuRevision(raw, snapshot.activeNames),
  };
}

export function registerMenuLayout(app: Hono<Env>) {
  app.get("/api/studio/menu-layout", async (c) => {
    return c.json(await getMenuLayoutSnapshot(c.env.DB, c.get("tenant")));
  });

  app.put("/api/studio/menu-layout", async (c) => {
    const body = screenMenuLayoutSchema.parse(await c.req.json());
    const saved = await applyMenuLayout(c.env.DB, c.get("tenant"), body);
    return c.json({ data: saved.layout, revision: saved.revision });
  });

  app.put("/api/objects/reorder", async (c) => {
    const body = reorderBodySchema.parse(await c.req.json());
    if ("layout" in body) {
      const layout = await applyMenuLayout(
        c.env.DB,
        c.get("tenant"),
        body.layout,
        body.expectedRevision,
      );
      return c.json({ data: layout.layout, revision: layout.revision });
    }
    const updated = await reorderScreens(c.env.DB, c.get("tenant"), body.names);
    return c.json({ data: updated });
  });
}
