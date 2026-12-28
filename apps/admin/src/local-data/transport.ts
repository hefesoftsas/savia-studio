import { invalidateObjectCatalog, type MetadataRead } from "./catalog-read";
import { localRecordLinks } from "./link-snapshots";
import { embeddedApiPathname } from "@/api/embedded-transport";
import { isOfflineError } from "@/offline/offline-error";
import { LocalDeleteConflict, type LocalStore } from "./store";
import type { SyncTransport } from "./contracts";
import {
  LocalRecordNotFound,
  queryRecords,
  querySummary,
  queryRecordDetail,
} from "./query";
import {
  readWorkspaceMetadata,
  writeWorkspaceMetadata,
  removeWorkspaceMetadata,
} from "./session";

const response = (error: string, status = 503) =>
  Response.json({ error }, { status });
function localRecordFailure(error: unknown) {
  if (error instanceof LocalRecordNotFound)
    return response("Registro no encontrado.", 404);
  if (error instanceof LocalDeleteConflict)
    return response("El registro cambió; recarga antes de eliminar.", 409);
  return response(
    error instanceof Error
      ? error.message
      : "No se pudo guardar o consultar el registro local.",
    error instanceof SyntaxError ? 422 : 400,
  );
}
// Check the definition and hydration in one committed snapshot. Only a
// cold online page can use the server while replication runs. A bundle may
// touch other collections, so every pending edit rules out that shortcut.
function readReplicaState(
  store: LocalStore,
  collection: string,
  initial = false,
) {
  const { db } = store;
  return db.transaction(
    "r",
    [db.collections, db.syncState, db.outbox],
    async () => {
      const [definition, state] = await Promise.all([
        db.collections.get(collection),
        db.syncState.get(collection),
      ]);
      const hydrated = !!state?.hydrated;
      const useServerPage =
        initial &&
        !hydrated &&
        navigator.onLine !== false &&
        definition?.capability !== "remote" &&
        !(await db.outbox.count()) &&
        !(await store.authorizationError());
      return { definition, hydrated, useServerPage };
    },
  );
}

/** Routes replicated CRM operations through the local store. */
export function createLocalTransport(
  store: LocalStore,
  network: SyncTransport,
  syncNow: (collection?: string, force?: boolean) => Promise<void>,
  requestSync: () => void = () => {
    void syncNow().catch(() => undefined);
  },
  revalidatedMetadata = new Map<string, MetadataRead>(),
  beginBootstrap?: () => () => boolean,
): SyncTransport {
  return async (path, init = {}) => {
    if (!embeddedApiPathname(path)) return response("Ruta no permitida.", 400);
    const url = new URL(path, "https://local.invalid");
    const segments = url.pathname
      .split("/")
      .filter(Boolean)
      .map(decodeURIComponent);
    const method = (init.method ?? "GET").toUpperCase();
    const bootstrapRoute =
      url.pathname === "/api/bootstrap" ||
      url.pathname === "/api/business/setup";
    const coveredBySync =
      method === "POST" && url.pathname === "/api/bootstrap"
        ? beginBootstrap?.()
        : undefined;
    if (segments[1] === "local-sync") return network(path, init);
    if (method === "GET" && segments[1] === "collection-relations")
      return network(path, { ...init, cache: "no-store" });
    // Destructive confirmation must always reflect the current backend scope.
    // Do not persist previews or fall back to stale/offline metadata.
    if (
      method === "GET" &&
      segments[1] === "objects" &&
      segments.length === 4 &&
      segments[3] === "deletion-preview"
    )
      return network(path, { ...init, cache: "no-store" });
    if (
      method === "GET" &&
      segments[1] === "records" &&
      segments.length === 4 &&
      !["summary", "bulk"].includes(segments[3]) &&
      init.cache === "no-store"
    )
      return network(path, { ...init, cache: "no-store" });

    if (
      method === "POST" &&
      bootstrapRoute &&
      navigator.onLine === false &&
      (await store.db.collections.count()) > 0
    )
      return Response.json({ ok: true });
    if (
      segments[1] === "record-links" &&
      segments.length === 4 &&
      method === "GET"
    )
      return localRecordLinks(
        store,
        network,
        path,
        init,
        segments[2],
        segments[3],
      );
    const historyRestore =
      segments[1] === "record-history" &&
      segments.length === 6 &&
      segments[5] === "restore" &&
      ["GET", "PUT"].includes(method);
    const trashRestore =
      method === "POST" &&
      segments[1] === "records" &&
      segments.length === 5 &&
      segments[4] === "restore";
    const restoring = historyRestore || trashRestore;
    const bulkWrite =
      method === "POST" &&
      segments[1] === "records" &&
      segments.length === 4 &&
      segments[3] === "bulk";
    if (restoring || bulkWrite) {
      const collection = segments[2],
        id = segments[3];
      if (
        restoring &&
        ((await store.db.outbox
          .where("[collection+id]")
          .equals([collection, id])
          .filter((mutation) => !mutation.quarantined)
          .count()) ||
          (await store.getPendingBundle(collection, id)))
      )
        return Response.json(
          {
            error:
              "Hay cambios locales pendientes. Sincroniza o resuelve los conflictos antes de restaurar.",
            code: "LOCAL_RECORD_CHANGES_PENDING",
          },
          { status: 409 },
        );
      if (trashRestore) {
        const refreshReplica = async () => {
          if (init.signal?.aborted) return;
          try {
            await syncNow(collection, true);
          } catch {
            if (init.signal?.aborted) return;
            try {
              await requestSync();
            } catch {}
          }
        };
        let result: Response;
        try {
          result = await network(path, init);
        } catch (error) {
          if ((error as { name?: string } | null)?.name !== "AbortError")
            await refreshReplica();
          throw error;
        }
        if (
          result.ok ||
          [404, 408, 409].includes(result.status) ||
          result.status >= 500
        )
          await refreshReplica();
        return result;
      }
      const result = await network(path, init);
      if (method !== "GET" && result.ok) {
        // Keep the server outcome if refreshing the replica fails.
        try {
          await syncNow(collection, true);
        } catch {
          requestSync();
        }
      }
      return result;
    }
    const recordRoute =
      segments[1] === "records" &&
      ((segments.length === 3 && ["GET", "POST"].includes(method)) ||
        (segments.length === 4 &&
          segments[3] === "summary" &&
          method === "GET") ||
        (segments.length === 4 &&
          !["summary", "bulk"].includes(segments[3]) &&
          ["GET", "PATCH", "DELETE"].includes(method)));
    const detailRoute =
      segments[1] === "record-detail" &&
      segments.length === 4 &&
      method === "GET";
    if (recordRoute && segments[2] && method !== "GET") {
      const collection = segments[2];
      const action =
        method === "POST" ? "create" : method === "PATCH" ? "update" : "delete";
      // Resolve code before opening IndexedDB. A network wait inside a
      // transaction can let the browser commit it before the write.
      const validation =
        action === "delete"
          ? undefined
          : await import("@savia/studio-shared/record-validation");
      const write = async () => {
        const definition = await store.db.collections.get(collection);
        if (!definition) return "missing" as const;
        if (definition.capability === "remote") return "remote" as const;
        if (!(await store.db.syncState.get(collection))?.hydrated)
          return "cold" as const;
        if (definition.capability !== "read-write")
          return response("Esta colección es de solo lectura local.", 403);
        const id = action === "create" ? crypto.randomUUID() : segments[3];
        const existing =
          action === "create" ? undefined : await store.get(collection, id);
        if (action !== "create" && (!existing || existing.deleted_at != null))
          return response("Registro no encontrado.", 404);
        const deleteVersion =
          action === "delete" ? url.searchParams.get("version") : null;
        const expectsLocalDraft = deleteVersion === "local";
        if (
          deleteVersion !== null &&
          !expectsLocalDraft &&
          (!/^\d+$/.test(deleteVersion) ||
            !Number.isSafeInteger(Number(deleteVersion)) ||
            Number(deleteVersion) < 1)
        )
          return response("La versión del registro no es válida.", 422);
        const input =
          action === "delete"
            ? {}
            : (JSON.parse(String(init.body ?? "{}")) as Record<
                string,
                unknown
              >);
        const validated = !validation
          ? { data: undefined, errors: {} }
          : validation.validateRecord(
              definition.object,
              Object.fromEntries(
                Object.entries({ ...existing, ...input }).filter(
                  ([key]) => key in definition.object.config.fields,
                ),
              ),
            );
        if (Object.keys(validated.errors).length)
          return response(Object.values(validated.errors).join(" "), 422);
        const baseVersion =
          deleteVersion !== null
            ? expectsLocalDraft
              ? null
              : Number(deleteVersion)
            : action === "update" && typeof input._version === "number"
              ? input._version
              : existing?._version;
        const { data, mutationId } = await store.mutateWithReceipt(
          collection,
          action,
          id,
          validated.data,
          baseVersion,
        );
        // A durable local transaction, not a network acknowledgement, is success here.
        return Response.json(
          { data, local: true, mutationId },
          { status: action === "create" ? 201 : 200 },
        );
      };
      // Validate and enqueue against one snapshot. Otherwise a large pull can
      // run between every read and the subsequent durable write. Deletes keep
      // their version check at mutation time, including unconfirmed drafts.
      const attempt = async () => {
        try {
          const db = store.db;
          return await (action === "delete"
            ? write()
            : db.transaction(
                "rw",
                [db.records, db.syncState, db.outbox, db.collections],
                write,
              ));
        } catch (error) {
          return localRecordFailure(error);
        }
      };
      let result = await attempt();
      if (result === "missing" || result === "cold") {
        // Provision outside IndexedDB and recheck permissions on return.
        const known = result === "cold";
        await syncNow(collection);
        result = await attempt();
        if (result === "cold" || (known && typeof result === "string"))
          return response(
            "Esta colección todavía no está lista sin conexión. Conecta para completar la descarga.",
          );
      }
      if (typeof result !== "string") return result;
      // Remote writes fall through to the shared post-write sync hook.
    }
    if ((recordRoute || detailRoute) && segments[2] && method === "GET") {
      const collection = segments[2];
      const initial = await readReplicaState(store, collection, true);
      if (initial.useServerPage) {
        requestSync();
        return network(path, { ...init, cache: "no-store" });
      }
      let { definition, hydrated } = initial;
      if (!definition) {
        await syncNow(collection);
        ({ definition, hydrated } = await readReplicaState(store, collection));
        if (!definition && (await store.authorizationError()))
          return response("Acceso revocado.", 403);
      }
      if (definition?.object.config.studio?.requestPage?.crud)
        return network(path, init);
      if (definition && definition.capability !== "remote") {
        if (
          method === "GET" &&
          segments[1] === "records" &&
          segments.length === 3 &&
          url.searchParams.get("trash") === "true" &&
          definition.object.config.studio?.capabilities
        )
          // Scoped replicas receive removals for deleted records, not their data.
          return network(path, { ...init, cache: "no-store" });
        if (!hydrated) {
          await syncNow(collection);
          const ready = await readReplicaState(store, collection);
          if (!ready.definition && (await store.authorizationError()))
            return response("Acceso revocado.", 403);
          if (
            !ready.hydrated ||
            !ready.definition ||
            ready.definition.capability === "remote"
          )
            return response(
              "Esta colección todavía no está lista sin conexión. Conecta para completar la descarga.",
            );
          definition = ready.definition;
        }
        try {
          if (
            method === "GET" &&
            segments[1] === "records" &&
            segments.length === 3
          )
            return Response.json(
              await queryRecords(
                store.db,
                collection,
                definition.object,
                url.searchParams,
              ),
            );
          if (
            method === "GET" &&
            segments[1] === "records" &&
            segments[3] === "summary"
          )
            return Response.json(
              await querySummary(
                store.db,
                collection,
                definition.object,
                url.searchParams,
              ),
            );
          if (detailRoute) {
            // The metadata, relationship keys and page documents must belong
            // to one committed projection, even if a pull is queued meanwhile.
            const { db } = store;
            return await db.transaction(
              "r",
              [db.syncState, db.collections, db.records, db.outbox],
              async () => {
                const [states, definitions] = await Promise.all([
                  db.syncState.toArray(),
                  db.collections.toArray(),
                ]);
                if (states.some((s) => s.authorizationError))
                  return response("Acceso revocado.", 403);
                const hydrated = new Set(
                  states.filter((s) => s.hydrated).map((s) => s.collection),
                );
                if (!hydrated.has(collection))
                  return response("La colección todavía no está disponible.");
                return Response.json(
                  await queryRecordDetail(
                    db,
                    collection,
                    segments[3],
                    url.searchParams,
                    definitions,
                    hydrated,
                  ),
                );
              },
            );
          }
          if (method === "GET" && segments.length === 4) {
            const document = await store.get(collection, segments[3]);
            if (!document || document.deleted_at != null)
              return response("Registro no encontrado.", 404);
            return Response.json({ data: document });
          }
        } catch (error) {
          return localRecordFailure(error);
        }
      }
    }
    // Only non-sensitive UI metadata is cached; credentials and actions never are.
    const isExtensionSettings =
      segments[1] === "extensions" &&
      (segments.length === 2 ||
        (segments.length === 4 && segments[3] === "settings"));
    const cacheable =
      method === "GET" &&
      (["objects", "views"].includes(segments[1]) || isExtensionSettings);
    const key = `${store.scope}:metadata:${path}`;
    const useCachedMetadata = cacheable && init.cache !== "no-store";
    const objectCatalog = segments[1] === "objects" && segments.length === 2;
    const emptyViews =
      useCachedMetadata && segments[1] === "views" && segments.length === 3
        ? { data: [], default: null }
        : undefined;
    const beginMetadataRead = () => {
      const read = { checkedAt: Date.now() };
      revalidatedMetadata.set(key, read);
      return read;
    };
    const saveMetadata = async (
      response: Response,
      read: { checkedAt: number },
    ) => {
      const body = await response.json();
      if (revalidatedMetadata.get(key) !== read) return;
      await writeWorkspaceMetadata(key, body);
      if (objectCatalog && revalidatedMetadata.get(key) === read)
        await writeWorkspaceMetadata(`${store.scope}:objects`, body);
    };
    let cached = useCachedMetadata
      ? await readWorkspaceMetadata<unknown>(key)
      : undefined;
    if (useCachedMetadata && cached === undefined && objectCatalog) {
      cached = await readWorkspaceMetadata<unknown>(`${store.scope}:objects`);
    }
    if (emptyViews && cached === undefined && navigator.onLine === false)
      cached = emptyViews;
    if (cached !== undefined) {
      const lastRevalidated = revalidatedMetadata.get(key)?.checkedAt ?? 0;
      if (navigator.onLine !== false && Date.now() - lastRevalidated > 60_000) {
        const read = beginMetadataRead();
        void network(path, init)
          .then((result) =>
            result.ok ? saveMetadata(result, read) : undefined,
          )
          .catch(() => undefined);
      }
      return Response.json(cached);
    }
    if (useCachedMetadata && path === "/api/objects" && !init.cache) {
      const join = revalidatedMetadata.get(key)?.join;
      if (
        join &&
        !init.credentials &&
        !Array.from(new Headers(init.headers).keys()).some(
          (header) => header !== "content-type" && header !== "accept",
        )
      )
        return Response.json(await join(init.signal));
    }
    let result: Response;
    const read = cacheable ? beginMetadataRead() : undefined;
    try {
      result = await network(path, init);
    } catch (error) {
      if (isOfflineError(error)) {
        const fallback = cached ?? emptyViews;
        if (fallback !== undefined) return Response.json(fallback);
        if (
          method === "POST" &&
          bootstrapRoute &&
          (await store.db.collections.count()) > 0
        )
          return Response.json({ ok: true });
      }
      throw error;
    }
    if (read && result.ok) await saveMetadata(result.clone(), read);
    if (!result.ok && result.status >= 500) {
      const fallback = cached ?? emptyViews;
      if (fallback !== undefined) return Response.json(fallback);
    }
    if (
      result.status >= 500 &&
      method === "POST" &&
      bootstrapRoute &&
      (await store.db.collections.count()) > 0
    )
      return Response.json({ ok: true });
    const solutionCatalogMutation =
      segments[1] === "solutions" &&
      (segments[2] === "activate" ||
        segments[2] === "install" ||
        method === "PATCH");
    const extensionCatalogMutation =
      segments[1] === "extensions" || segments[1] === "plugin-store";
    if (method !== "GET" && result.ok) {
      if (segments[1] === "views" && segments[2]) {
        const viewKey = `${store.scope}:metadata:/api/views/${encodeURIComponent(segments[2])}`;
        revalidatedMetadata.delete(viewKey);
        await removeWorkspaceMetadata(viewKey).catch(() => undefined);
      }
      // A verified opening or a full sync during this request covers an
      // unchanged bootstrap. Other writes always keep their own wake-up.
      const alreadyChecked =
        coveredBySync?.() &&
        !store.hasSyncError &&
        result.headers.get("X-Savia-Bootstrap-Replica") === "unchanged";
      if (
        (bootstrapRoute && !alreadyChecked) ||
        segments[1] === "records" ||
        segments[1] === "record-history"
      ) {
        requestSync();
      }
      if (
        segments[1] === "objects" ||
        (segments[1] === "crm-workspace" &&
          (segments[2] === "install" ||
            (segments.length === 4 &&
              ["salesforce", "zoho", "pipedrive"].includes(segments[2]) &&
              segments[3] === "install"))) ||
        solutionCatalogMutation ||
        extensionCatalogMutation ||
        (segments[1] === "record-history-settings" && method === "PUT") ||
        segments[1] === "collection-bindings" ||
        segments[1] === "sources"
      ) {
        await invalidateObjectCatalog(store.scope, revalidatedMetadata);
      }
      if (extensionCatalogMutation || solutionCatalogMutation) {
        // Package installs and removals change the same tenant extension catalog.
        // Finish invalidation before the caller refreshes the screen menu.
        await removeWorkspaceMetadata(
          `${store.scope}:metadata:/api/extensions`,
        );
        for (const k of revalidatedMetadata.keys()) {
          if (k.startsWith(`${store.scope}:metadata:/api/extensions`)) {
            revalidatedMetadata.delete(k);
          }
        }
      }
    }
    return result;
  };
}
