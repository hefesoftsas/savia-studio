import type { Context, Hono } from "hono";
import { z } from "zod";
import { dialectFor, serializeBatchOn } from "@savia/db/dialect";
import { databaseConflict } from "@savia/db/errors";
import {
  pluginProjectIdSchema,
  pluginProjectSaveSchema,
  pluginProjectPatchSaveSchema,
  pluginProjectRestoreSchema,
  type PluginProjectSave,
  pluginProjectFilesSchema,
  pluginPendingProposalSchema,
  type PluginAuthoringProvider,
  type PluginProjectFiles,
} from "@savia/studio-shared/plugin-projects";
import {
  applyDraftPatch,
  fingerprint,
} from "@savia/studio-shared/plugin-draft-diff";
import { guard, transaction } from "./services";
import {
  findRevision,
  findRevisionHead,
  insertRevision,
  makeRevision,
  materializeRevision,
  revisionMetadata,
  type ProjectScope,
} from "./plugin-project-revisions";
import { findOwnedEditorExtension } from "./plugin-editor-extension-artifacts";
import type { ProjectEditorExtensionReference } from "@savia/studio-shared/plugin-editor-extensions";
import type { Env } from "./context";
import { fail } from "./context";
import type { PluginStoreOptions } from "./plugin-store";

import {
  encodePluginFilesJson,
  decodePluginFilesJson,
} from "./plugin-file-storage";

const MAX_PROJECTS_PER_SCOPE = 100;
const REVISION_PAGE_SIZE = 30;

type ProjectRow = {
  id: string;
  label?: string;
  files: string;
  history: string;
  editor_extensions?: string;
  installed_editor_extensions?: string;
  provider?: PluginAuthoringProvider | null;
  proposal_payload?: string | null;
  version: number;
  updated_at: string;
};

function projectLabel(filesJson: string): string {
  try {
    const files = JSON.parse(filesJson) as PluginProjectFiles;
    const manifest = z
      .object({ label: z.string().trim().min(1).max(120) })
      .passthrough()
      .safeParse(JSON.parse(files["savia-extension.json"]));
    return manifest.success ? manifest.data.label : "Untitled plugin";
  } catch {
    return "Untitled plugin";
  }
}

async function readProposal(payload?: string | null) {
  if (!payload) return {};
  try {
    return {
      pendingProposal: pluginPendingProposalSchema.parse(
        JSON.parse(await decodePluginFilesJson(payload)),
      ),
    };
  } catch {
    // Failure of an optional proposal must never block access to saved code.
    return { proposalUnavailable: true };
  }
}

async function toProject(row: ProjectRow) {
  return {
    id: row.id,
    files: JSON.parse(
      await decodePluginFilesJson(row.files),
    ) as PluginProjectFiles,
    history: JSON.parse(row.history) as Array<{
      role: "user" | "assistant";
      content: string;
    }>,
    editorExtensions: JSON.parse(row.editor_extensions ?? "[]") as string[],
    installedEditorExtensions: JSON.parse(
      row.installed_editor_extensions ?? "[]",
    ) as ProjectEditorExtensionReference[],
    version: row.version,
    updatedAt: row.updated_at,
    supportsPatches: true,
    ...(row.provider ? { provider: row.provider } : {}),
    ...(await readProposal(row.proposal_payload)),
  };
}

async function readProject(db: D1Database, scope: ProjectScope) {
  return db
    .prepare(
      "SELECT * FROM plugin_authoring_projects WHERE tenant_id=? AND principal_id=? AND id=?",
    )
    .bind(scope.tenant, scope.principalId, scope.id)
    .first<ProjectRow>();
}

async function readProjectWithProposal(db: D1Database, scope: ProjectScope) {
  // Keep the source and proposal in separate rows to respect D1's row limit.
  const [projects, proposals] = await db.batch([
    db
      .prepare(
        "SELECT * FROM plugin_authoring_projects WHERE tenant_id=? AND principal_id=? AND id=?",
      )
      .bind(scope.tenant, scope.principalId, scope.id),
    db
      .prepare(
        "SELECT payload FROM plugin_project_proposals WHERE tenant_id=? AND principal_id=? AND project_id=?",
      )
      .bind(scope.tenant, scope.principalId, scope.id),
  ]);
  const row = projects.results[0] as ProjectRow | undefined;
  const proposal = proposals.results[0] as { payload: string } | undefined;
  return row ? { ...row, proposal_payload: proposal?.payload ?? null } : null;
}

async function projectExists(db: D1Database, scope: ProjectScope) {
  return !!(await db
    .prepare(
      "SELECT 1 FROM plugin_authoring_projects WHERE tenant_id=? AND principal_id=? AND id=?",
    )
    .bind(scope.tenant, scope.principalId, scope.id)
    .first());
}

async function hasRevisions(db: D1Database, scope: ProjectScope) {
  return !!(await db
    .prepare(
      "SELECT 1 FROM plugin_project_revisions WHERE tenant_id=? AND principal_id=? AND project_id=? LIMIT 1",
    )
    .bind(scope.tenant, scope.principalId, scope.id)
    .first());
}

async function commitProject(
  db: D1Database,
  scope: ProjectScope,
  statements: D1PreparedStatement[],
) {
  serializeBatchOn(
    statements[0],
    "studio:plugin-project:" +
      JSON.stringify([scope.tenant, scope.principalId, scope.id]),
  );
  try {
    return await transaction(db, statements);
  } catch (error) {
    if (databaseConflict(error))
      return fail("Plugin project version conflict.", 409);
    throw error;
  }
}

async function legacyRevision(row: ProjectRow) {
  const files = pluginProjectFilesSchema.parse(
    JSON.parse(await decodePluginFilesJson(row.files)),
  );
  return {
    files,
    row: await makeRevision(
      files,
      row.version,
      row.updated_at,
      "initial",
      null,
    ),
  };
}

function positiveVersion(value: string | undefined) {
  if (!value || !/^[1-9]\d*$/.test(value)) return null;
  const version = Number(value);
  return Number.isSafeInteger(version) ? version : null;
}

async function requireProjectAdmin(
  c: Context<Env>,
  options: PluginStoreOptions,
  projectId: string,
) {
  const tenant = c.get("tenant");
  const principalId = c.get("principalId");
  if (
    typeof tenant !== "string" ||
    !tenant ||
    typeof principalId !== "string" ||
    !principalId
  )
    fail("Authentication is required.", 401);
  if (!options.canManageExtension)
    fail("Extension administration is not available.", 403);
  let allowed = false;
  try {
    allowed = await options.canManageExtension({
      tenantId: tenant,
      principalId,
      extensionId: projectId,
    });
  } catch {
    allowed = false;
  }
  if (!allowed) fail("Extension administration is required.", 403);
  return { tenant, principalId };
}

export function registerPluginProjects(
  app: Hono<Env>,
  options: PluginStoreOptions,
): void {
  app.get("/api/plugin-projects", async (c) => {
    const { tenant, principalId } = await requireProjectAdmin(
      c,
      options,
      "plugin-projects",
    );
    const result = await c.env.DB.prepare(
      `SELECT id,label,installed_editor_extensions,version,updated_at FROM plugin_authoring_projects
       WHERE tenant_id=? AND principal_id=? ORDER BY updated_at DESC,id`,
    )
      .bind(tenant, principalId)
      .all<ProjectRow>();
    return c.json({
      data: result.results.map((row) => ({
        id: row.id,
        label: row.label,
        installedEditorExtensions: JSON.parse(
          row.installed_editor_extensions ?? "[]",
        ) as ProjectEditorExtensionReference[],
        version: row.version,
        updatedAt: row.updated_at,
      })),
    });
  });

  app.get("/api/plugin-projects/:id", async (c) => {
    const id = pluginProjectIdSchema.safeParse(c.req.param("id"));
    if (!id.success) return fail("Invalid project ID.", 400);
    const { tenant, principalId } = await requireProjectAdmin(
      c,
      options,
      id.data,
    );
    const row = await readProjectWithProposal(c.env.DB, {
      tenant,
      principalId,
      id: id.data,
    });
    if (!row) return fail("Plugin project not found.", 404);
    return c.json({ data: await toProject(row) });
  });

  app.get("/api/plugin-projects/:id/revisions", async (c) => {
    const id = pluginProjectIdSchema.safeParse(c.req.param("id"));
    if (!id.success) return fail("Invalid project ID.", 400);
    const { tenant, principalId } = await requireProjectAdmin(
      c,
      options,
      id.data,
    );
    const scope = { tenant, principalId, id: id.data };
    if (!(await projectExists(c.env.DB, scope)))
      return fail("Plugin project not found.", 404);
    const rawBefore = c.req.query("before");
    const before = rawBefore === undefined ? null : positiveVersion(rawBefore);
    if (rawBefore !== undefined && before === null)
      return fail("Invalid revision cursor.", 400);
    const result = await c.env.DB.prepare(
      `SELECT version,created_at,origin,restored_from,changed_files,kind,bytes
      FROM plugin_project_revisions WHERE tenant_id=? AND principal_id=? AND project_id=?
      ${before === null ? "" : "AND version<?"} ORDER BY version DESC LIMIT ?`,
    )
      .bind(
        tenant,
        principalId,
        id.data,
        ...(before === null ? [] : [before]),
        REVISION_PAGE_SIZE + 1,
      )
      .all<Parameters<typeof revisionMetadata>[0]>();
    let rows = result.results;
    if (!rows.length && !(await hasRevisions(c.env.DB, scope))) {
      const project = await readProject(c.env.DB, scope);
      if (!project) return fail("Plugin project not found.", 404);
      const legacy = await legacyRevision(project);
      rows = before === null || legacy.row.version < before ? [legacy.row] : [];
    }
    const hasMore = rows.length > REVISION_PAGE_SIZE;
    const page = rows.slice(0, REVISION_PAGE_SIZE).map(revisionMetadata);
    return c.json({
      data: page,
      nextBefore: hasMore ? page.at(-1)!.version : null,
    });
  });

  app.get("/api/plugin-projects/:id/revisions/:version", async (c) => {
    const id = pluginProjectIdSchema.safeParse(c.req.param("id"));
    const version = positiveVersion(c.req.param("version"));
    if (!id.success || version === null)
      return fail("Invalid revision coordinate.", 400);
    const { tenant, principalId } = await requireProjectAdmin(
      c,
      options,
      id.data,
    );
    const scope = { tenant, principalId, id: id.data };
    if (!(await projectExists(c.env.DB, scope)))
      return fail("Plugin project not found.", 404);
    const row = await findRevision(c.env.DB, scope, version);
    if (row)
      return c.json({
        data: {
          ...revisionMetadata(row),
          files: await materializeRevision(c.env.DB, scope, row),
        },
      });
    if (!(await hasRevisions(c.env.DB, scope))) {
      const project = await readProject(c.env.DB, scope);
      if (project && project.version === version) {
        const legacy = await legacyRevision(project);
        return c.json({
          data: { ...revisionMetadata(legacy.row), files: legacy.files },
        });
      }
    }
    return fail("Plugin revision not found.", 404);
  });

  app.put("/api/plugin-projects/:id", async (c) => {
    const id = pluginProjectIdSchema.safeParse(c.req.param("id"));
    if (!id.success) return fail("Invalid project ID.", 400);
    const { tenant, principalId } = await requireProjectAdmin(
      c,
      options,
      id.data,
    );
    const scope = { tenant, principalId, id: id.data };
    let input: unknown;
    try {
      input = await c.req.json();
    } catch {
      return fail("Invalid JSON body.", 400);
    }
    const fields = input && typeof input === "object" ? input : {};
    const parsed = Object.hasOwn(fields, "restoreHash")
      ? pluginProjectRestoreSchema.safeParse(input)
      : Object.hasOwn(fields, "patch")
        ? pluginProjectPatchSaveSchema.safeParse(input)
        : pluginProjectSaveSchema.safeParse(input);
    if (!parsed.success) return fail("Invalid plugin project.", 422);
    const request = parsed.data;
    if (request.version === 0 && request.restoreVersion !== undefined)
      return fail("A new project cannot restore a revision.", 422);

    const current =
      request.version === 0 ? null : await readProject(c.env.DB, scope);
    if (
      request.version > 0 &&
      (!current || current.version !== request.version)
    )
      return fail("Plugin project version conflict.", 409);
    const previousFiles = current
      ? pluginProjectFilesSchema.parse(
          JSON.parse(await decodePluginFilesJson(current.files)),
        )
      : null;
    const patch = "patch" in request ? request.patch : undefined;
    const compact = !!patch || "restoreHash" in request;
    let restored: PluginProjectFiles | undefined;
    let restoredHash: string | undefined;
    if (request.restoreVersion !== undefined) {
      const requested = await findRevision(
        c.env.DB,
        scope,
        request.restoreVersion,
      );
      if (requested) {
        restored = await materializeRevision(c.env.DB, scope, requested);
        restoredHash = requested.target_hash;
      } else if (
        current &&
        current.version === request.restoreVersion &&
        !(await hasRevisions(c.env.DB, scope))
      ) {
        restored = previousFiles!;
        restoredHash = await fingerprint(restored);
      } else {
        return fail("Plugin revision not found.", 404);
      }
    }

    let data: PluginProjectSave;
    if ("restoreHash" in request) {
      if (!restored || restoredHash !== request.restoreHash)
        return fail("The selected revision has changed.", 409);
      data = {
        version: request.version,
        restoreVersion: request.restoreVersion,
        files: restored,
        history: [],
        editorExtensions: [],
        installedEditorExtensions: [],
      };
    } else if ("patch" in request) {
      if (!previousFiles) return fail("Plugin project version conflict.", 409);
      const { patch, ...metadata } = request;
      try {
        data = {
          ...metadata,
          files: await applyDraftPatch(previousFiles, patch),
        };
      } catch {
        return fail("The patch does not apply to the current project.", 422);
      }
    } else data = request;
    if (data.restoreVersion !== undefined && current) {
      // Restoring source never rewinds the conversation or editor settings.
      data.history = JSON.parse(current.history);
      data.editorExtensions = JSON.parse(current.editor_extensions ?? "[]");
      data.installedEditorExtensions = JSON.parse(
        current.installed_editor_extensions ?? "[]",
      );
      data.provider = current.provider ?? undefined;
      data.pendingProposal = null;
    }
    // Patch transport must obey the same total size limit as a full save
    // after restoring the server-owned settings and conversation.
    if (
      (compact || data.restoreVersion !== undefined) &&
      !pluginProjectSaveSchema.safeParse(data).success
    )
      return fail("Invalid reconstructed plugin project.", 422);

    const references = data.installedEditorExtensions;
    for (const reference of references) {
      const installation = await findOwnedEditorExtension(c.env.DB, {
        tenantId: tenant,
        principalId,
        ...reference,
      });
      if (!installation?.compatibility.supported)
        return fail(
          "Installed editor extension reference is unavailable or incompatible.",
          422,
        );
    }
    const referencesJson = JSON.stringify(references);
    const dialect = dialectFor(c.env.DB);
    const validReferences = `(SELECT count(*) FROM (SELECT ? AS references_json) input, ${dialect.jsonEach("input.references_json", "$", "refs")} JOIN plugin_editor_extension_installations installed ON installed.id=${dialect.jsonText("refs.value", "$.installationId")} AND installed.sha256=${dialect.jsonText("refs.value", "$.sha256")} WHERE installed.tenant_id=? AND installed.principal_id=?) = ?`;
    const refArgs = [referencesJson, tenant, principalId, references.length];
    // applyDraftPatch has already verified both hashes on the patch path.
    const filesHash =
      "restoreHash" in request
        ? request.restoreHash
        : (patch?.target ?? (await fingerprint(data.files)));
    const previousHash =
      patch?.base ?? (previousFiles ? await fingerprint(previousFiles) : null);
    const filesChanged = previousHash !== filesHash;
    if (restoredHash !== undefined && restoredHash !== filesHash)
      return fail("Restored files do not match the selected revision.", 422);

    if (data.pendingProposal) {
      try {
        await applyDraftPatch(data.files, data.pendingProposal.patch);
      } catch {
        return fail(
          "The pending proposal does not apply to the saved files.",
          422,
        );
      }
    }
    const proposal =
      data.pendingProposal === undefined
        ? filesChanged
          ? null
          : undefined
        : data.pendingProposal;
    const proposalPayload = proposal
      ? await encodePluginFilesJson(JSON.stringify(proposal), {
          compressIfSmaller: true,
        })
      : null;
    const now = new Date().toISOString();
    const storedFiles =
      current && !filesChanged
        ? current.files
        : await encodePluginFilesJson(JSON.stringify(data.files));
    const provider = data.provider ?? current?.provider ?? null;
    const statements: D1PreparedStatement[] = [];
    const db = c.env.DB;
    let writeGuard: ReturnType<typeof guard>;
    if (!current) {
      writeGuard = guard(
        db,
        `SELECT (SELECT count(*) FROM plugin_authoring_projects WHERE tenant_id=? AND principal_id=?) < ?
          AND NOT EXISTS (SELECT 1 FROM plugin_authoring_projects WHERE tenant_id=? AND principal_id=? AND id=?)
          AND ${validReferences}`,
        [
          tenant,
          principalId,
          MAX_PROJECTS_PER_SCOPE,
          tenant,
          principalId,
          id.data,
          ...refArgs,
        ],
      );
      statements.push(
        db
          .prepare(
            `INSERT INTO plugin_authoring_projects
        (tenant_id,principal_id,id,label,files,history,editor_extensions,installed_editor_extensions,version,updated_at,provider)
        VALUES (?,?,?,?,?,?,?,?,1,?,?)`,
          )
          .bind(
            tenant,
            principalId,
            id.data,
            projectLabel(JSON.stringify(data.files)),
            storedFiles,
            JSON.stringify(data.history),
            JSON.stringify(data.editorExtensions),
            referencesJson,
            now,
            provider,
          ),
      );
      statements.push(
        insertRevision(
          db,
          scope,
          await makeRevision(
            data.files,
            1,
            now,
            data.revisionOrigin ?? "initial",
            null,
          ),
        ),
      );
    } else {
      const latest = await findRevisionHead(db, scope);
      if (latest && latest.target_hash !== previousHash)
        return fail(
          "Plugin revision history does not match the current project.",
          409,
        );
      const legacy = latest ? null : await legacyRevision(current);
      const previous = latest
        ? { row: latest, files: previousFiles! }
        : legacy!;
      // Seed legacy projects before their first overwrite, in the same transaction.
      if (legacy) statements.push(insertRevision(db, scope, legacy.row));
      if (filesChanged || data.restoreVersion !== undefined) {
        statements.push(
          insertRevision(
            db,
            scope,
            await makeRevision(
              data.files,
              data.version + 1,
              now,
              data.restoreVersion !== undefined
                ? "restore"
                : (data.revisionOrigin ?? "edit"),
              data.restoreVersion ?? null,
              previous,
              patch,
            ),
          ),
        );
      }
      writeGuard = guard(
        db,
        `SELECT EXISTS(SELECT 1 FROM plugin_authoring_projects
          WHERE tenant_id=? AND principal_id=? AND id=? AND version=? AND files=? AND updated_at=?)
          AND ${validReferences}`,
        [
          tenant,
          principalId,
          id.data,
          data.version,
          current.files,
          current.updated_at,
          ...refArgs,
        ],
      );
      // The guard and update share the same transaction. Write the project before
      // its revisions so the foreign key also holds for newly created projects.
      statements.unshift(
        db
          .prepare(
            `UPDATE plugin_authoring_projects
        SET label=?,files=?,history=?,editor_extensions=?,installed_editor_extensions=?,
          provider=?,version=version+1,updated_at=?
        WHERE tenant_id=? AND principal_id=? AND id=? AND version=?`,
          )
          .bind(
            projectLabel(JSON.stringify(data.files)),
            storedFiles,
            JSON.stringify(data.history),
            JSON.stringify(data.editorExtensions),
            referencesJson,
            provider,
            now,
            tenant,
            principalId,
            id.data,
            data.version,
          ),
      );
    }
    if (proposal !== undefined) {
      statements.push(
        db
          .prepare(
            `DELETE FROM plugin_project_proposals
        WHERE tenant_id=? AND principal_id=? AND project_id=?`,
          )
          .bind(tenant, principalId, id.data),
      );
      if (proposalPayload)
        statements.push(
          db
            .prepare(
              `INSERT INTO plugin_project_proposals
          (tenant_id,principal_id,project_id,payload) VALUES (?,?,?,?)`,
            )
            .bind(tenant, principalId, id.data, proposalPayload),
        );
    }
    let savedProposal = proposal ? { pendingProposal: proposal } : {};
    if (!compact && proposal === undefined && current) {
      const stored = await db
        .prepare(
          "SELECT payload FROM plugin_project_proposals WHERE tenant_id=? AND principal_id=? AND project_id=?",
        )
        .bind(tenant, principalId, id.data)
        .first<{ payload: string }>();
      if (stored) savedProposal = await readProposal(stored.payload);
    }
    // Permissions can change while a large revision is being calculated.
    const verified = await requireProjectAdmin(c, options, id.data);
    if (verified.tenant !== tenant || verified.principalId !== principalId)
      return fail("Plugin project scope changed.", 403);
    await commitProject(db, scope, [
      writeGuard.start,
      ...statements,
      writeGuard.end,
    ]);
    if (compact)
      return c.json({
        data: { id: id.data, version: data.version + 1, updatedAt: now },
      });
    return c.json({
      data: {
        id: id.data,
        files: data.files,
        history: data.history,
        editorExtensions: data.editorExtensions,
        installedEditorExtensions: references,
        version: data.version + 1,
        updatedAt: now,
        supportsPatches: true,
        ...(provider ? { provider } : {}),
        ...savedProposal,
      },
    });
  });

  app.delete("/api/plugin-projects/:id", async (c) => {
    const id = pluginProjectIdSchema.safeParse(c.req.param("id"));
    if (!id.success) return fail("Invalid project ID.", 400);
    const { tenant, principalId } = await requireProjectAdmin(
      c,
      options,
      id.data,
    );
    const rawVersion = c.req.query("version");
    const version = rawVersion === undefined ? NaN : Number(rawVersion);
    if (!Number.isSafeInteger(version) || version < 1)
      return fail("An explicit project version is required.", 400);
    const db = c.env.DB;
    const existing = await readProject(db, {
      tenant,
      principalId,
      id: id.data,
    });
    if (!existing) return fail("Plugin project not found.", 404);
    if (existing.version !== version)
      return fail("Plugin project version conflict.", 409);
    const state = guard(
      db,
      "SELECT EXISTS(SELECT 1 FROM plugin_authoring_projects WHERE tenant_id=? AND principal_id=? AND id=? AND version=? AND files=? AND updated_at=?)",
      [
        tenant,
        principalId,
        id.data,
        version,
        existing.files,
        existing.updated_at,
      ],
    );
    await requireProjectAdmin(c, options, id.data);
    await commitProject(db, { tenant, principalId, id: id.data }, [
      state.start,
      db
        .prepare(
          "DELETE FROM plugin_project_proposals WHERE tenant_id=? AND principal_id=? AND project_id=?",
        )
        .bind(tenant, principalId, id.data),
      db
        .prepare(
          "DELETE FROM plugin_project_revisions WHERE tenant_id=? AND principal_id=? AND project_id=?",
        )
        .bind(tenant, principalId, id.data),
      db
        .prepare(
          "DELETE FROM plugin_authoring_projects WHERE tenant_id=? AND principal_id=? AND id=? AND version=?",
        )
        .bind(tenant, principalId, id.data, version),
      state.end,
    ]);
    return c.body(null, 204);
  });
}
