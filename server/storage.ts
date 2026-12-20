// Preconfigured storage helpers for Manus WebDev templates
// Uploads via Forge Server presigned URL to S3 (PUT direct).
// Downloads return /manus-storage/{key} paths served via 307 redirect.

import { ENV } from "./_core/env";
import { promises as fsp } from "node:fs";
import path from "node:path";

// ---------------------------------------------------------------------------
// Local private storage (Yaamur-Workspace local copy).
// When YAAMUR_STORAGE_DIR is set, objects are written to / read from that
// directory on this machine only. There is no HTTP route that serves this
// directory; bytes leave the server only through the authorized download path
// (/api/ops/files/:id), after record and permission checks, and are decrypted
// there. When it is not set, the original Manus storage behaviour below applies.
// ---------------------------------------------------------------------------
function localStorageRoot(): string | null {
  const dir = process.env.YAAMUR_STORAGE_DIR?.trim();
  return dir ? path.resolve(dir) : null;
}

function localObjectPath(root: string, key: string): string {
  if (!/^[A-Za-z0-9_\-./]+$/.test(key) || key.split("/").some(p => p === ".." || p === ""))
    throw new Error("Invalid storage key");
  const full = path.resolve(root, ...key.split("/"));
  if (!full.startsWith(root + path.sep)) throw new Error("Invalid storage key");
  return full;
}

// ---------------------------------------------------------------------------
// Database-backed private storage (for hosts without a persistent disk).
// When YAAMUR_STORAGE_MODE=db, encrypted object bytes are kept in the
// yaamur_storage_objects table of the same database, split into 1 MB chunks.
// Bytes are already encrypted by ops-crypto before they reach this layer.
// ---------------------------------------------------------------------------
const CHUNK_BYTES = 1024 * 1024;
let _pool: import("mysql2/promise").Pool | null = null;
let _tableReady: Promise<void> | null = null;

export function isDbStorageEnabled(): boolean {
  return process.env.YAAMUR_STORAGE_MODE?.trim() === "db";
}

async function storagePool() {
  if (!_pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is required for database storage");
    const mysql = await import("mysql2/promise");
    _pool = mysql.createPool(url);
  }
  if (!_tableReady) {
    const pool = _pool;
    _tableReady = pool
      .query(
        "CREATE TABLE IF NOT EXISTS yaamur_storage_objects (objectKey VARCHAR(512) NOT NULL, chunkNo INT NOT NULL, data MEDIUMBLOB NOT NULL, PRIMARY KEY (objectKey, chunkNo))",
      )
      .then(() => undefined)
      .catch(e => {
        _tableReady = null;
        throw e;
      });
  }
  await _tableReady;
  return _pool;
}

function checkKey(key: string): string {
  if (!/^[A-Za-z0-9_\-./]+$/.test(key) || key.split("/").some(p => p === ".." || p === ""))
    throw new Error("Invalid storage key");
  return key;
}

export async function dbObjectPut(key: string, bytes: Buffer): Promise<void> {
  const pool = await storagePool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query("DELETE FROM yaamur_storage_objects WHERE objectKey = ?", [key]);
    const count = Math.max(1, Math.ceil(bytes.length / CHUNK_BYTES));
    for (let i = 0; i < count; i++) {
      await conn.query(
        "INSERT INTO yaamur_storage_objects (objectKey, chunkNo, data) VALUES (?, ?, ?)",
        [key, i, bytes.subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES)],
      );
    }
    await conn.commit();
  } catch (e) {
    await conn.rollback().catch(() => undefined);
    throw e;
  } finally {
    conn.release();
  }
}

async function dbObjectGet(key: string): Promise<Buffer> {
  const pool = await storagePool();
  const [rows] = await pool.query(
    "SELECT data FROM yaamur_storage_objects WHERE objectKey = ? ORDER BY chunkNo",
    [key],
  );
  const list = rows as { data: Buffer }[];
  if (!list.length) throw new Error("Storage object not found");
  return Buffer.concat(list.map(r => r.data));
}

export function isLocalStorageEnabled(): boolean {
  return isDbStorageEnabled() || localStorageRoot() !== null;
}

/** Reads raw (still encrypted) object bytes from local private storage. */
export async function storageReadLocal(relKey: string): Promise<Buffer> {
  if (isDbStorageEnabled()) return dbObjectGet(checkKey(normalizeKey(relKey)));
  const root = localStorageRoot();
  if (!root) throw new Error("Local storage is not configured");
  return fsp.readFile(localObjectPath(root, normalizeKey(relKey)));
}

function getForgeConfig() {
  const forgeUrl = ENV.forgeApiUrl;
  const forgeKey = ENV.forgeApiKey;

  if (!forgeUrl || !forgeKey) {
    throw new Error(
      "Storage config missing: set MANUS_API_URL and MANUS_API_KEY",
    );
  }

  return { forgeUrl: forgeUrl.replace(/\/+$/, ""), forgeKey };
}

function normalizeKey(relKey: string): string {
  return relKey.replace(/^\/+/, "");
}

function appendHashSuffix(relKey: string): string {
  const hash = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  const lastDot = relKey.lastIndexOf(".");
  if (lastDot === -1) return `${relKey}_${hash}`;
  return `${relKey.slice(0, lastDot)}_${hash}${relKey.slice(lastDot)}`;
}

export async function storagePut(
  relKey: string,
  data: Buffer | Uint8Array | string,
  contentType = "application/octet-stream",
): Promise<{ key: string; url: string }> {
  if (isDbStorageEnabled()) {
    const key = checkKey(appendHashSuffix(normalizeKey(relKey)));
    await dbObjectPut(key, typeof data === "string" ? Buffer.from(data) : Buffer.from(data));
    return { key, url: "" };
  }
  const root = localStorageRoot();
  if (root) {
    const key = appendHashSuffix(normalizeKey(relKey));
    const target = localObjectPath(root, key);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.${crypto.randomUUID()}.tmp`;
    await fsp.writeFile(tmp, typeof data === "string" ? Buffer.from(data) : data, { flag: "wx" });
    await fsp.rename(tmp, target);
    // No public URL exists for local objects.
    return { key, url: "" };
  }
  const { forgeUrl, forgeKey } = getForgeConfig();
  const key = appendHashSuffix(normalizeKey(relKey));

  // 1. Get presigned PUT URL from Forge
  const presignUrl = new URL("v1/storage/presign/put", forgeUrl + "/");
  presignUrl.searchParams.set("path", key);

  const presignResp = await fetch(presignUrl, {
    headers: { Authorization: `Bearer ${forgeKey}` },
  });

  if (!presignResp.ok) {
    const msg = await presignResp.text().catch(() => presignResp.statusText);
    throw new Error(`Storage presign failed (${presignResp.status}): ${msg}`);
  }

  const { url: s3Url } = (await presignResp.json()) as { url: string };
  if (!s3Url) throw new Error("Forge returned empty presign URL");

  // 2. PUT file directly to S3
  const blob =
    typeof data === "string"
      ? new Blob([data], { type: contentType })
      : new Blob([data as any], { type: contentType });

  const uploadResp = await fetch(s3Url, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: blob,
  });

  if (!uploadResp.ok) {
    throw new Error(`Storage upload to S3 failed (${uploadResp.status})`);
  }

  return { key, url: `/manus-storage/${key}` };
}

export async function storageGet(relKey: string): Promise<{ key: string; url: string }> {
  const key = normalizeKey(relKey);
  return { key, url: `/manus-storage/${key}` };
}

export async function storageGetSignedUrl(relKey: string): Promise<string> {
  const { forgeUrl, forgeKey } = getForgeConfig();
  const key = normalizeKey(relKey);

  const getUrl = new URL("v1/storage/presign/get", forgeUrl + "/");
  getUrl.searchParams.set("path", key);

  const resp = await fetch(getUrl, {
    headers: { Authorization: `Bearer ${forgeKey}` },
  });

  if (!resp.ok) {
    const msg = await resp.text().catch(() => resp.statusText);
    throw new Error(`Storage signed URL failed (${resp.status}): ${msg}`);
  }

  const { url } = (await resp.json()) as { url: string };
  if (!url) throw new Error("Storage did not return a download URL");
  return url;
}
