import {
  dashboardLayoutSchema,
  type DashboardLayout,
} from "@savia/studio-shared/dashboard-layout";

type StoredLayout = { layout: string; revision: number };

export class DashboardLayoutConflict extends Error {
  constructor() {
    super("Dashboard layout changed since it was read");
    this.name = "DashboardLayoutConflict";
  }
}

export function createDashboardLayoutRepository(database: D1Database) {
  return {
    async get(principalId: string, tenantId: number) {
      const row = await database
        .prepare(
          "SELECT layout, revision FROM user_dashboard_layouts WHERE principal_id=? AND tenant_id=?",
        )
        .bind(principalId, tenantId)
        .first<StoredLayout>();
      if (!row) return undefined;
      return {
        data: dashboardLayoutSchema.parse(JSON.parse(row.layout) as unknown),
        revision: row.revision,
      };
    },

    async save(
      principalId: string,
      tenantId: number,
      input: unknown,
      expectedRevision?: number,
    ) {
      const layout: DashboardLayout = dashboardLayoutSchema.parse(input);
      const now = new Date().toISOString();
      if (expectedRevision !== undefined) {
        const current = await this.get(principalId, tenantId);
        if ((current?.revision ?? 0) !== expectedRevision)
          throw new DashboardLayoutConflict();
        if (current) {
          const result = await database
            .prepare(
              "UPDATE user_dashboard_layouts SET layout=?, revision=revision+1, updated_at=? WHERE principal_id=? AND tenant_id=? AND revision=?",
            )
            .bind(
              JSON.stringify(layout),
              now,
              principalId,
              tenantId,
              expectedRevision,
            )
            .run();
          if ((result.meta?.changes ?? 0) !== 1)
            throw new DashboardLayoutConflict();
        } else {
          const result = await database
            .prepare(
              "INSERT INTO user_dashboard_layouts (principal_id, tenant_id, layout, revision, updated_at) VALUES (?, ?, ?, 1, ?) ON CONFLICT(principal_id, tenant_id) DO NOTHING",
            )
            .bind(principalId, tenantId, JSON.stringify(layout), now)
            .run();
          if ((result.meta?.changes ?? 0) !== 1)
            throw new DashboardLayoutConflict();
        }
      } else {
        await database
          .prepare(
            "INSERT INTO user_dashboard_layouts (principal_id, tenant_id, layout, revision, updated_at) VALUES (?, ?, ?, 1, ?) ON CONFLICT(principal_id, tenant_id) DO UPDATE SET layout=excluded.layout, revision=user_dashboard_layouts.revision+1, updated_at=excluded.updated_at",
          )
          .bind(principalId, tenantId, JSON.stringify(layout), now)
          .run();
      }
      const saved = await this.get(principalId, tenantId);
      if (!saved) throw new Error("Dashboard layout was not stored");
      return saved;
    },
  };
}
