import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";

const MAX_OBJECT_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_BYTES = 128 * 1024 * 1024;
const MAX_OBJECTS = 2048;
const MAX_UPLOADS = 128;
const MAX_PARTS = 2048;
const MAX_METADATA_BYTES = 16 * 1024;
const LOCK = 1396790858;
const fields = {
  contentType: "content-type",
  contentLanguage: "content-language",
  contentDisposition: "content-disposition",
  contentEncoding: "content-encoding",
  cacheControl: "cache-control",
} as const;

type Row = {
  key: string;
  version: string;
  etag: string;
  size: number;
  uploaded: Date;
  http: Record<string, string>;
  custom: Record<string, string>;
  storage_class: string;
  data?: Buffer;
};
type Input =
  ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob;
const columns =
  "key, version, etag, size, uploaded, http, custom, storage_class";

function validKey(key: string) {
  if (!key || key.includes("\0") || Buffer.byteLength(key) > 1024)
    throw new RangeError("Invalid object key.");
}
function validPart(n: number) {
  if (!Number.isInteger(n) || n < 1 || n > 10000)
    throw new RangeError("Invalid multipart part number.");
}
function metadata(options: R2MultipartOptions | R2PutOptions) {
  if (options.ssecKey !== undefined)
    throw new Error("SSE-C is unsupported by the PostgreSQL object store.");
  if (
    (["md5", "sha1", "sha256", "sha384", "sha512"] as const).some(
      (key) => (options as R2PutOptions)[key] !== undefined,
    )
  )
    throw new Error(
      "Explicit checksums are unsupported by the PostgreSQL object store.",
    );
  if (
    options.storageClass &&
    !["Standard", "InfrequentAccess"].includes(options.storageClass)
  )
    throw new Error("Unsupported storage class.");
  const http: Record<string, string> = {};
  const input = options.httpMetadata;
  for (const [field, header] of Object.entries(fields)) {
    const v =
      input instanceof Headers
        ? input.get(header)
        : input?.[field as keyof typeof fields];
    if (v != null) http[field] = v;
  }
  const expiry =
    input instanceof Headers ? input.get("expires") : input?.cacheExpiry;
  if (expiry) {
    const date = new Date(expiry);
    if (!Number.isFinite(date.getTime()))
      throw new Error("Invalid cache expiry.");
    http.cacheExpiry = date.toISOString();
  }
  const custom = options.customMetadata ?? {};
  if (
    Object.values(custom).some((v) => typeof v !== "string") ||
    Buffer.byteLength(JSON.stringify({ http, custom })) > MAX_METADATA_BYTES
  )
    throw new RangeError("Object metadata exceeds the supported limit.");
  return { http, custom, storageClass: options.storageClass ?? "Standard" };
}
function object(row: Row): R2Object {
  const http: R2HTTPMetadata = {};
  for (const field of Object.keys(fields) as (keyof typeof fields)[])
    if (row.http[field] !== undefined) http[field] = row.http[field];
  if (row.http.cacheExpiry) http.cacheExpiry = new Date(row.http.cacheExpiry);
  const md5 = Uint8Array.from(Buffer.from(row.etag, "hex")).buffer;
  return {
    key: row.key,
    version: row.version,
    etag: row.etag,
    httpEtag: JSON.stringify(row.etag),
    size: Number(row.size),
    uploaded: row.uploaded,
    httpMetadata: http,
    customMetadata: row.custom,
    storageClass: row.storage_class,
    checksums: { md5, toJSON: () => ({ md5: row.etag }) },
    writeHttpMetadata(headers: Headers) {
      for (const [field, header] of Object.entries(fields))
        if (row.http[field] !== undefined) headers.set(header, row.http[field]);
      if (http.cacheExpiry)
        headers.set("expires", http.cacheExpiry.toUTCString());
    },
  };
}
function etag(data: Buffer) {
  return createHash("md5").update(data).digest("hex");
}
async function bodyBytes(value: Input): Promise<Buffer> {
  if (value === null) return Buffer.alloc(0);
  if (typeof value === "string") {
    if (Buffer.byteLength(value) > MAX_OBJECT_BYTES)
      throw new RangeError("Object exceeds 5 MiB.");
    return Buffer.from(value);
  }
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    const b =
      value instanceof ArrayBuffer
        ? Buffer.from(value)
        : Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    if (b.length > MAX_OBJECT_BYTES)
      throw new RangeError("Object exceeds 5 MiB.");
    return Buffer.from(b);
  }
  if (value instanceof Blob && value.size > MAX_OBJECT_BYTES)
    throw new RangeError("Object exceeds 5 MiB.");
  const stream = value instanceof Blob ? value.stream() : value;
  const reader = stream.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      if (!(chunk instanceof Uint8Array))
        throw new TypeError("Object stream must contain bytes.");
      size += chunk.byteLength;
      if (size > MAX_OBJECT_BYTES) {
        await reader.cancel().catch(() => {});
        throw new RangeError("Object exceeds 5 MiB.");
      }
      chunks.push(Buffer.from(chunk));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}
function conditional(input?: R2Conditional | Headers): R2Conditional {
  if (!(input instanceof Headers)) return input ?? {};
  const result: R2Conditional = { secondsGranularity: true };
  if (input.has("if-match")) result.etagMatches = input.get("if-match")!;
  if (input.has("if-none-match"))
    result.etagDoesNotMatch = input.get("if-none-match")!;
  if (input.has("if-unmodified-since"))
    result.uploadedBefore = new Date(input.get("if-unmodified-since")!);
  if (input.has("if-modified-since"))
    result.uploadedAfter = new Date(input.get("if-modified-since")!);
  return result;
}
function matches(row: Row | null, condition: R2Conditional) {
  const match = (tag: string) =>
    tag === "*" ? !!row : !!row && tag.replace(/^"|"$/g, "") === row.etag;
  if (condition.etagMatches !== undefined && !match(condition.etagMatches))
    return false;
  if (
    condition.etagDoesNotMatch !== undefined &&
    match(condition.etagDoesNotMatch)
  )
    return false;
  if (!row) return true;
  const time = (d: Date) => {
    if (!Number.isFinite(d.getTime()))
      throw new RangeError("Invalid conditional date.");
    return condition.secondsGranularity
      ? Math.floor(d.getTime() / 1000)
      : d.getTime();
  };
  if (
    condition.uploadedBefore &&
    time(row.uploaded) >= time(condition.uploadedBefore)
  )
    return false;
  if (
    condition.uploadedAfter &&
    time(row.uploaded) <= time(condition.uploadedAfter)
  )
    return false;
  return true;
}
function range(
  value: R2Range | Headers | undefined,
  size: number,
): { offset: number; length: number } | undefined {
  if (!value) return undefined;
  let offset: number, length: number;
  if (value instanceof Headers) {
    const header = value.get("range");
    if (!header) return undefined;
    const m = /^bytes=(\d*)-(\d*)$/.exec(header);
    if (!m || (!m[1] && !m[2])) throw new RangeError("Invalid byte range.");
    if (!m[1]) {
      offset = Math.max(0, size - Number(m[2]));
      length = size - offset;
    } else {
      offset = Number(m[1]);
      length = m[2] ? Number(m[2]) - offset + 1 : size - offset;
    }
  } else if ("suffix" in value) {
    if (!Number.isSafeInteger(value.suffix) || value.suffix <= 0)
      throw new RangeError("Invalid suffix.");
    offset = Math.max(0, size - value.suffix);
    length = size - offset;
  } else {
    offset = value.offset ?? 0;
    length = value.length ?? size - offset;
  }
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    offset >= size ||
    length <= 0
  )
    throw new RangeError("Unsatisfiable byte range.");
  return { offset, length: Math.min(length, size - offset) };
}

export class PostgresObjectStore implements R2Bucket {
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  private async write<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)", [LOCK]);
      await client.query(
        "DELETE FROM savia_objects.uploads WHERE created < now() - interval '24 hours'",
      );
      const result = await run(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
  private async row(
    key: string,
    client: Pool | PoolClient = this.pool,
    data = false,
  ): Promise<Row | null> {
    validKey(key);
    const result = await client.query<Row>(
      `SELECT ${columns}${data ? ", data" : ""} FROM savia_objects.objects WHERE key = $1`,
      [key],
    );
    return result.rows[0] ?? null;
  }
  async head(key: string): Promise<R2Object | null> {
    const row = await this.row(key);
    return row ? object(row) : null;
  }
  get(key: string): Promise<R2ObjectBody | null>;
  get(
    key: string,
    options: R2GetOptions & { onlyIf: R2Conditional | Headers },
  ): Promise<R2ObjectBody | R2Object | null>;
  get(key: string, options?: R2GetOptions): Promise<R2ObjectBody | null>;
  async get(
    key: string,
    options: R2GetOptions = {},
  ): Promise<R2ObjectBody | R2Object | null> {
    if (options.ssecKey !== undefined)
      throw new Error("SSE-C is unsupported by the PostgreSQL object store.");
    const row = await this.row(key, this.pool, true);
    if (!row) return null;
    if (!matches(row, conditional(options.onlyIf))) return object(row);
    const selected = range(options.range, Number(row.size));
    const bytes = selected
      ? row.data!.subarray(selected.offset, selected.offset + selected.length)
      : row.data!;
    const response = new Response(new Uint8Array(bytes), {
      headers: row.http.contentType
        ? { "content-type": row.http.contentType }
        : undefined,
    });
    return Object.defineProperties(
      Object.assign(object(row), {
        ...(selected ? { range: selected } : {}),
        body: response.body!,
        arrayBuffer: () => response.arrayBuffer(),
        bytes: async () => new Uint8Array(await response.arrayBuffer()),
        text: () => response.text(),
        json: <T>() => response.json() as Promise<T>,
        blob: () => response.blob(),
      }),
      { bodyUsed: { enumerable: true, get: () => response.bodyUsed } },
    ) as R2ObjectBody;
  }
  private async quota(
    client: PoolClient,
    extraBytes: number,
    extraObjects = 0,
    extraUploads = 0,
    extraParts = 0,
  ) {
    const { rows } = await client.query<{
      bytes: string;
      objects: string;
      uploads: string;
      parts: string;
    }>(`
      SELECT (COALESCE((SELECT sum(size) FROM savia_objects.objects),0) +
              COALESCE((SELECT sum(octet_length(data)) FROM savia_objects.parts),0))::text AS bytes,
             (SELECT count(*) FROM savia_objects.objects)::text AS objects,
             (SELECT count(*) FROM savia_objects.uploads)::text AS uploads,
             (SELECT count(*) FROM savia_objects.parts)::text AS parts`);
    const q = rows[0];
    if (
      +q.bytes + extraBytes > MAX_TOTAL_BYTES ||
      +q.objects + extraObjects > MAX_OBJECTS ||
      +q.uploads + extraUploads > MAX_UPLOADS ||
      +q.parts + extraParts > MAX_PARTS
    )
      throw new RangeError("PostgreSQL object store quota exceeded.");
  }
  private async save(
    client: PoolClient,
    key: string,
    data: Buffer,
    meta: ReturnType<typeof metadata>,
  ): Promise<R2Object> {
    const row: Row = {
      key,
      version: randomUUID(),
      etag: etag(data),
      size: data.length,
      uploaded: new Date(),
      http: meta.http,
      custom: meta.custom,
      storage_class: meta.storageClass,
    };
    await client.query(
      `INSERT INTO savia_objects.objects (key,version,etag,size,uploaded,http,custom,storage_class,data)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (key) DO UPDATE SET
      version=EXCLUDED.version, etag=EXCLUDED.etag, size=EXCLUDED.size, uploaded=EXCLUDED.uploaded,
      http=EXCLUDED.http, custom=EXCLUDED.custom, storage_class=EXCLUDED.storage_class, data=EXCLUDED.data`,
      [
        key,
        row.version,
        row.etag,
        row.size,
        row.uploaded,
        row.http,
        row.custom,
        row.storage_class,
        data,
      ],
    );
    return object(row);
  }
  put(
    key: string,
    value: Input,
    options: R2PutOptions & { onlyIf: R2Conditional | Headers },
  ): Promise<R2Object | null>;
  put(key: string, value: Input, options?: R2PutOptions): Promise<R2Object>;
  async put(
    key: string,
    value: Input,
    options: R2PutOptions = {},
  ): Promise<R2Object | null> {
    validKey(key);
    const meta = metadata(options);
    const data = await bodyBytes(value);
    return this.write(async (client) => {
      const old = await this.row(key, client);
      if (!matches(old, conditional(options.onlyIf))) return null;
      await this.quota(client, data.length - (old?.size ?? 0), old ? 0 : 1);
      return this.save(client, key, data, meta);
    });
  }
  async delete(keys: string | string[]) {
    const all = typeof keys === "string" ? [keys] : keys;
    all.forEach(validKey);
    if (all.length)
      await this.write(async (client) => {
        await client.query(
          "DELETE FROM savia_objects.objects WHERE key = ANY($1::text[])",
          [all],
        );
      });
  }
  async list(options: R2ListOptions = {}): Promise<R2Objects> {
    const limit = options.limit ?? 1000;
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000)
      throw new RangeError("Object list limit must be between 1 and 1000.");
    const prefix = options.prefix ?? "";
    const delimiter = options.delimiter ?? "";
    let after = options.startAfter ?? "";
    if (options.cursor) {
      try {
        const cursor = JSON.parse(
          Buffer.from(options.cursor, "base64url").toString("utf8"),
        ) as { prefix: string; delimiter: string; after: string };
        if (
          cursor.prefix !== prefix ||
          cursor.delimiter !== delimiter ||
          typeof cursor.after !== "string"
        )
          throw new Error();
        after = cursor.after;
      } catch {
        throw new Error("Invalid object list cursor.");
      }
    }
    const { rows } = await this.pool.query<Row>(
      `SELECT ${columns} FROM savia_objects.objects WHERE starts_with(key, $1)`,
      [prefix],
    );
    const entries = new Map<string, Row | null>();
    for (const row of rows) {
      const split = delimiter ? row.key.indexOf(delimiter, prefix.length) : -1;
      if (split >= 0)
        entries.set(row.key.slice(0, split + delimiter.length), null);
      else entries.set(row.key, row);
    }
    const compare = (a: string, b: string) =>
      Buffer.compare(Buffer.from(a), Buffer.from(b));
    const ordered = [...entries.entries()]
      .sort(([a], [b]) => compare(a, b))
      .filter(([key]) => !after || compare(key, after) > 0);
    const page = ordered.slice(0, limit);
    const result = {
      objects: page.flatMap(([, row]) => (row ? [object(row)] : [])),
      delimitedPrefixes: page.flatMap(([key, row]) => (row ? [] : [key])),
    };
    if (ordered.length > limit) {
      const cursor = Buffer.from(
        JSON.stringify({ prefix, delimiter, after: page[page.length - 1][0] }),
      ).toString("base64url");
      return { ...result, truncated: true, cursor };
    }
    return { ...result, truncated: false };
  }
  async createMultipartUpload(
    key: string,
    options: R2MultipartOptions = {},
  ): Promise<R2MultipartUpload> {
    validKey(key);
    const meta = metadata(options);
    const id = randomUUID();
    await this.write(async (client) => {
      await this.quota(client, 0, 0, 1);
      await client.query(
        `INSERT INTO savia_objects.uploads (id,key,meta) VALUES ($1,$2,$3)`,
        [id, key, meta],
      );
    });
    return this.resumeMultipartUpload(key, id);
  }
  resumeMultipartUpload(key: string, id: string): R2MultipartUpload {
    validKey(key);
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        id,
      )
    )
      throw new Error("Invalid multipart upload ID.");
    const upload = async (client: PoolClient) => {
      const { rows } = await client.query<{
        meta: ReturnType<typeof metadata>;
      }>("SELECT meta FROM savia_objects.uploads WHERE id=$1 AND key=$2", [
        id,
        key,
      ]);
      if (!rows[0]) throw new Error("Multipart upload not found.");
      return rows[0].meta;
    };
    return {
      key,
      uploadId: id,
      uploadPart: async (n, value, options = {}) => {
        validPart(n);
        if (options.ssecKey !== undefined)
          throw new Error(
            "SSE-C is unsupported by the PostgreSQL object store.",
          );
        const data = await bodyBytes(value);
        const tag = etag(data);
        await this.write(async (client) => {
          await upload(client);
          const { rows } = await client.query<{
            total: string;
            old: number | null;
          }>(
            `SELECT COALESCE(sum(octet_length(data)),0)::text AS total,
             max(octet_length(data)) FILTER (WHERE part_number=$2) AS old
             FROM savia_objects.parts WHERE upload_id=$1`,
            [id, n],
          );
          const previous = rows[0].old;
          if (+rows[0].total + data.length - (previous ?? 0) > MAX_OBJECT_BYTES)
            throw new RangeError("Multipart object exceeds 5 MiB.");
          await this.quota(
            client,
            data.length - (previous ?? 0),
            0,
            0,
            previous === null ? 1 : 0,
          );
          await client.query(
            `INSERT INTO savia_objects.parts (upload_id,part_number,etag,data) VALUES ($1,$2,$3,$4)
            ON CONFLICT (upload_id,part_number) DO UPDATE SET etag=EXCLUDED.etag,data=EXCLUDED.data`,
            [id, n, tag, data],
          );
        });
        return { partNumber: n, etag: tag };
      },
      complete: async (parts) => {
        if (!parts.length || parts.length > MAX_PARTS)
          throw new RangeError("Invalid multipart part count.");
        const ordered = [...parts].sort((a, b) => a.partNumber - b.partNumber);
        const seen = new Set<number>();
        for (const part of ordered) {
          validPart(part.partNumber);
          if (seen.has(part.partNumber))
            throw new Error("Duplicate multipart part.");
          seen.add(part.partNumber);
        }
        return this.write(async (client) => {
          const meta = await upload(client);
          const { rows } = await client.query<{
            part_number: number;
            etag: string;
            data: Buffer;
          }>(
            "SELECT part_number,etag,data FROM savia_objects.parts WHERE upload_id=$1 ORDER BY part_number",
            [id],
          );
          const byNumber = new Map(rows.map((r) => [r.part_number, r]));
          const chunks = ordered.map((p) => {
            const row = byNumber.get(p.partNumber);
            if (!row || row.etag !== p.etag.replace(/^"|"$/g, ""))
              throw new Error("Invalid multipart part or ETag.");
            return row.data;
          });
          const data = Buffer.concat(chunks);
          if (data.length > MAX_OBJECT_BYTES)
            throw new RangeError("Multipart object exceeds 5 MiB.");
          const old = await this.row(key, client);
          // Deleting the upload releases all its parts in this same transaction.
          await client.query("DELETE FROM savia_objects.uploads WHERE id=$1", [
            id,
          ]);
          await this.quota(client, data.length - (old?.size ?? 0), old ? 0 : 1);
          return this.save(client, key, data, meta);
        });
      },
      abort: async () => {
        await this.write(async (client) => {
          await upload(client);
          await client.query("DELETE FROM savia_objects.uploads WHERE id=$1", [
            id,
          ]);
        });
      },
    };
  }
  /** The caller owns the pool. */
  close(): void {}
}

/** Initialize private storage once per database, safely across concurrent instances. */
export async function createPostgresObjectStore(
  pool: Pool,
): Promise<PostgresObjectStore> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [LOCK]);
    await client.query(`
      CREATE SCHEMA IF NOT EXISTS savia_objects;
      REVOKE ALL ON SCHEMA savia_objects FROM PUBLIC;
      CREATE TABLE IF NOT EXISTS savia_objects.objects (
        key text PRIMARY KEY, version text NOT NULL, etag text NOT NULL,
        size integer NOT NULL CHECK (size >= 0 AND size <= 5242880),
        uploaded timestamptz NOT NULL, http jsonb NOT NULL, custom jsonb NOT NULL,
        storage_class text NOT NULL, data bytea NOT NULL CHECK (octet_length(data)=size)
      );
      CREATE TABLE IF NOT EXISTS savia_objects.uploads (
        id uuid PRIMARY KEY, key text NOT NULL, meta jsonb NOT NULL,
        created timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS savia_objects.parts (
        upload_id uuid NOT NULL REFERENCES savia_objects.uploads(id) ON DELETE CASCADE,
        part_number integer NOT NULL CHECK (part_number BETWEEN 1 AND 10000),
        etag text NOT NULL, data bytea NOT NULL CHECK (octet_length(data) <= 5242880),
        PRIMARY KEY (upload_id,part_number)
      );
      REVOKE ALL ON ALL TABLES IN SCHEMA savia_objects FROM PUBLIC;
    `);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  return new PostgresObjectStore(pool);
}
