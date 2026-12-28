import type { Course, DivisionalEnrolmentIndicators } from "@better-ttb/shared";

import type { ScraperDatabase } from "./scraper";

type ManifestDatabase = Pick<ScraperDatabase, "prepare">;

export interface CatalogArtifact {
  sessions: string[];
  scrapedAt: string;
  total: number;
  courses: Course[];
  divisionalEnrolmentIndicators?: DivisionalEnrolmentIndicators;
}

export interface CatalogVersion {
  key: string;
  etag: string;
  scrapedAt: string;
  publishedAt: string;
  total: number;
  encoding: "gzip";
  compressedBytes: number;
  uncompressedBytes: number;
}

export interface CatalogManifest {
  version: 1;
  active: CatalogVersion;
  previous?: CatalogVersion;
}

export interface CatalogKeyValue {
  get(key: string): Promise<string | null>;
  get(key: string, type: "arrayBuffer"): Promise<ArrayBuffer | null>;
  put(
    key: string,
    value: string | ArrayBuffer,
    options?: { expirationTtl?: number },
  ): Promise<void>;
  delete(key: string): Promise<void>;
}

interface LegacyCatalogMeta {
  etag: string;
  scrapedAt: string;
  total: number;
}

export function catalogKey(sessions: readonly string[]): string {
  return `catalog:${sessionKey(sessions)}`;
}

export function catalogMetaKey(sessions: readonly string[]): string {
  return `catalog:meta:${sessionKey(sessions)}`;
}

type CatalogScope = "artsci" | "combined";

export function catalogManifestKey(
  sessions: readonly string[],
  scope: CatalogScope = "artsci",
): string {
  const prefix = scope === "combined" ? "catalog:manifest:combined" : "catalog:manifest";
  return `${prefix}:${sessionKey(sessions)}`;
}

export function catalogBlobKey(
  sessions: readonly string[],
  runId: number,
): string {
  return `catalog:blob:${sessionKey(sessions)}:${runId}`;
}

export function sessionKey(sessions: readonly string[]): string {
  return normalizeSessions(sessions).join(",");
}

async function committedManifest(db: ManifestDatabase, sessions: readonly string[]) {
  const row = await db.prepare(
    `SELECT catalog_manifest FROM scrape_runs
     WHERE sessions = ? AND status = 'complete' AND catalog_manifest IS NOT NULL
     ORDER BY id DESC LIMIT 1`,
  ).bind(sessionKey(sessions)).first<{ catalog_manifest: string }>();
  return parseCatalogManifest(row?.catalog_manifest ?? null);
}

// Try each scope lazily. A visible pointer doesn't guarantee that its KV
// payload has reached this location yet, especially on first deployment.
async function* catalogManifests(
  kv: CatalogKeyValue,
  sessions: readonly string[],
  db?: ManifestDatabase,
) {
  let combined: CatalogManifest | null = null;
  if (db) {
    try {
      combined = await committedManifest(db, sessions);
    } catch (error) {
      // Keep the KV-only catalog available during migration or a D1 outage.
      console.warn("Could not read committed catalog manifest", error);
    }
  }
  combined ??= parseCatalogManifest(await kv.get(catalogManifestKey(sessions, "combined")));
  if (combined) yield combined;
  const arts = parseCatalogManifest(await kv.get(catalogManifestKey(sessions)));
  if (arts) yield arts;
}

export async function readCatalogManifest(
  kv: CatalogKeyValue,
  sessions: readonly string[],
  db?: ManifestDatabase,
): Promise<CatalogManifest | null> {
  for await (const manifest of catalogManifests(kv, sessions, db)) return manifest;
  return null;
}

export async function readCatalogSummary(
  kv: CatalogKeyValue,
  sessions: readonly string[],
  db?: ManifestDatabase,
): Promise<{ scrapedAt: string; total: number; etag: string } | null> {
  const manifest = await readCatalogManifest(kv, sessions, db);
  if (manifest) {
    return {
      scrapedAt: manifest.active.scrapedAt,
      total: manifest.active.total,
      etag: manifest.active.etag,
    };
  }
  const legacy = parseLegacyMeta(await kv.get(catalogMetaKey(sessions)));
  return legacy
    ? { scrapedAt: legacy.scrapedAt, total: legacy.total, etag: legacy.etag }
    : null;
}

type PublishableCatalog = Omit<CatalogArtifact, "courses"> & {
  courses: Course[] | AsyncIterable<string>;
};

export class ScrapeLeaseLostError extends Error {
  constructor() {
    super("Scrape lease is no longer owned by this invocation");
    this.name = "ScrapeLeaseLostError";
  }
}

export async function publishCatalog(
  kv: CatalogKeyValue,
  catalog: PublishableCatalog,
  runId: number,
  publishedAt: string,
  publication: "artsci" | {
    db: ManifestDatabase;
    activate: (manifest: CatalogManifest) => Promise<boolean>;
  } = "artsci",
): Promise<CatalogManifest> {
  const { compressed, uncompressedBytes } = await gzipCatalog(catalog);
  // Rotate and collect blobs within one scope, including on rollback.
  const guarded = typeof publication !== "string";
  const pointer = catalogManifestKey(catalog.sessions, guarded ? "combined" : publication);
  const committed = guarded ? await committedManifest(publication.db, catalog.sessions) : null;
  const previousManifest = committed ?? parseCatalogManifest(await kv.get(pointer));
  // Even two attempts at the same run must never overwrite each other's bytes.
  const baseKey = catalogBlobKey(catalog.sessions, runId);
  const active: CatalogVersion = {
    key: guarded ? `${baseKey}:attempt:${crypto.randomUUID()}` : baseKey,
    etag: `catalog-${runId}`,
    scrapedAt: catalog.scrapedAt,
    publishedAt,
    total: catalog.total,
    encoding: "gzip",
    compressedBytes: compressed.byteLength,
    uncompressedBytes,
  };
  const previous = previousManifest?.active.etag === active.etag
    ? previousManifest.previous
    : previousManifest?.active;
  const manifest: CatalogManifest = { version: 1, active, ...(previous ? { previous } : {}) };

  await kv.put(active.key, compressed);
  if (guarded) {
    // An unknown commit outcome must leave the blob intact. Only a definite
    // lease rejection lets us discard this attempt.
    if (!(await publication.activate(manifest))) {
      await discardBlob(kv, active.key);
      throw new ScrapeLeaseLostError();
    }
  } else {
    await kv.put(pointer, JSON.stringify(manifest));
  }

  // Do not collect a pre-migration blob still referenced by the KV pointer.
  const obsolete = guarded ? committed?.previous : previousManifest?.previous;
  if (
    obsolete && (!guarded || obsolete.key.includes(":attempt:")) &&
    obsolete.key !== active.key && obsolete.key !== previous?.key
  ) {
    await discardBlob(kv, obsolete.key);
  }

  return manifest;
}

async function discardBlob(kv: CatalogKeyValue, key: string) {
  try {
    await kv.delete(key);
  } catch (error) {
    console.warn("Could not collect unused catalog blob", key, error);
  }
}

export async function getCatalogResponse(
  kv: CatalogKeyValue,
  sessions: readonly string[],
  request: Request,
  db?: ManifestDatabase,
): Promise<Response | null> {
  for await (const manifest of catalogManifests(kv, sessions, db)) {
    const activeEtag = formatCatalogEtag(manifest.active.etag);
    const headers = catalogHeaders(activeEtag);

    if (matchesIfNoneMatch(request.headers.get("If-None-Match"), activeEtag)) {
      return new Response(null, { status: 304, headers });
    }

    const active = await readVersion(kv, manifest.active, request, headers);
    if (active) {
      return active;
    }

    if (manifest.previous) {
      const previousEtag = formatCatalogEtag(manifest.previous.etag);
      const previous = await readVersion(
        kv,
        manifest.previous,
        request,
        catalogHeaders(previousEtag),
      );
      if (previous) return previous;
    }
  }

  return await readLegacyCatalog(kv, sessions, request);
}

export function formatCatalogEtag(value: string): string {
  return `W/"${value.replaceAll('"', "")}"`;
}

export function matchesIfNoneMatch(value: string | null, etag: string): boolean {
  const expected = normalizeEtag(etag);
  return (
    value
      ?.split(",")
      .map((candidate) => candidate.trim())
      .some(
        (candidate) => candidate === "*" || normalizeEtag(candidate) === expected,
      ) ?? false
  );
}

function catalogHeaders(etag: string): Headers {
  return new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "public, max-age=0, must-revalidate",
    ETag: etag,
    Vary: "Accept-Encoding",
  });
}

async function readVersion(
  kv: CatalogKeyValue,
  version: CatalogVersion,
  request: Request,
  headers: Headers,
): Promise<Response | null> {
  const body = await kv.get(version.key, "arrayBuffer");
  if (!body) {
    return null;
  }

  if (request.headers.get("Accept-Encoding")?.includes("gzip")) {
    headers.set("Content-Encoding", "gzip");
    return new Response(body, { headers, encodeBody: "manual" });
  }

  return new Response(await gunzip(body), { headers });
}

async function readLegacyCatalog(
  kv: CatalogKeyValue,
  sessions: readonly string[],
  request: Request,
): Promise<Response | null> {
  const [catalog, rawMeta] = await Promise.all([
    kv.get(catalogKey(sessions)),
    kv.get(catalogMetaKey(sessions)),
  ]);
  if (!catalog) {
    return null;
  }

  const meta = parseLegacyMeta(rawMeta);
  const etag = meta ? formatCatalogEtag(meta.etag) : null;
  const headers = catalogHeaders(etag ?? "");
  if (!etag) {
    headers.delete("ETag");
  } else if (matchesIfNoneMatch(request.headers.get("If-None-Match"), etag)) {
    return new Response(null, { status: 304, headers });
  }

  return new Response(catalog, { headers });
}

function parseCatalogManifest(value: string | null): CatalogManifest | null {
  if (!value) {
    return null;
  }

  try {
    const parsed = JSON.parse(value) as unknown;
    if (!isRecord(parsed) || parsed.version !== 1) {
      return null;
    }
    const active = parseCatalogVersion(parsed.active);
    const previous = parseCatalogVersion(parsed.previous);
    if (!active) {
      return null;
    }
    return {
      version: 1,
      active,
      ...(previous ? { previous } : {}),
    };
  } catch {
    return null;
  }
}

function parseCatalogVersion(value: unknown): CatalogVersion | null {
  if (
    !isRecord(value) ||
    typeof value.key !== "string" ||
    typeof value.etag !== "string" ||
    typeof value.scrapedAt !== "string" ||
    typeof value.publishedAt !== "string" ||
    typeof value.total !== "number" ||
    value.encoding !== "gzip" ||
    typeof value.compressedBytes !== "number" ||
    typeof value.uncompressedBytes !== "number"
  ) {
    return null;
  }
  return value as unknown as CatalogVersion;
}

function parseLegacyMeta(value: string | null): LegacyCatalogMeta | null {
  if (!value) {
    return null;
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    if (
      !isRecord(parsed) ||
      typeof parsed.etag !== "string" ||
      typeof parsed.scrapedAt !== "string" ||
      typeof parsed.total !== "number"
    ) {
      return null;
    }
    return parsed as unknown as LegacyCatalogMeta;
  } catch {
    return null;
  }
}

function normalizeEtag(value: string): string {
  return value.trim().replace(/^W\//i, "").replace(/^"|"$/g, "");
}

function normalizeSessions(sessions: readonly string[]): string[] {
  const normalized = sessions
    .map((session) => session.trim())
    .filter((session) => session.length > 0);
  if (normalized.length === 0) {
    throw new Error("At least one session is required");
  }
  return normalized;
}

// Stream the D1 pages into gzip. Only the compressed artifact needs to fit
// in memory at once. The stored rows already contain serialized course JSON.
async function gzipCatalog({ courses, ...metadata }: PublishableCatalog) {
  const encoder = new TextEncoder();
  let uncompressedBytes = 0;
  async function* chunks() {
    yield JSON.stringify(metadata).slice(0, -1) + ',"courses":[';
    if (Array.isArray(courses)) {
      yield courses.map((course) => JSON.stringify(course)).join(",");
    } else {
      let first = true;
      for await (const page of courses) {
        yield first ? page : "," + page;
        first = false;
      }
    }
    yield "]}";
  }
  const iterator = chunks();
  const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      const chunk = await iterator.next();
      if (chunk.done) {
        controller.close();
        return;
      }
      const bytes = encoder.encode(chunk.value);
      uncompressedBytes += bytes.byteLength;
      controller.enqueue(bytes);
    },
  }).pipeThrough(new CompressionStream("gzip"));
  const compressed = await new Response(stream).arrayBuffer();
  return { compressed, uncompressedBytes };
}

async function gunzip(value: ArrayBuffer): Promise<ArrayBuffer> {
  const stream = new Blob([value])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).arrayBuffer();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
