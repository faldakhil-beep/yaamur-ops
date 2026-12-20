// Copies every encrypted object from YAAMUR_STORAGE_DIR into the yaamur_storage_objects table
// of DATABASE_URL, then verifies that every opsFiles/opsJobs storageKey is readable from the table
// and byte-identical to the file on disk. Usage: tsx -r dotenv/config scripts/storage-to-db.ts [--apply]
import { promises as fsp } from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { dbObjectPut } from "../server/storage";

const APPLY = process.argv.includes("--apply");
const root = path.resolve(process.env.YAAMUR_STORAGE_DIR!.trim());

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else if (!e.name.endsWith(".tmp")) out.push(p);
  }
  return out;
}

async function main() {
  const files = await walk(root);
  const keys = files.map(f => path.relative(root, f).split(path.sep).join("/"));
  const conn = await mysql.createConnection(process.env.DATABASE_URL!);
  const [refRows] = await conn.query(
    "SELECT storageKey FROM opsFiles UNION SELECT storageKey FROM opsJobs WHERE storageKey IS NOT NULL AND storageKey <> ''",
  );
  const refs = (refRows as { storageKey: string }[]).map(r => r.storageKey.replace(/^\/+/, ""));
  const onDisk = new Set(keys);
  const missing = refs.filter(k => !onDisk.has(k));
  console.log(`files on disk: ${keys.length}, referenced keys: ${refs.length}, referenced but missing on disk: ${missing.length}`);
  if (missing.length) console.log("missing sample:", missing.slice(0, 5));
  if (!APPLY) { await conn.end(); console.log("dry run only"); return; }

  let copied = 0;
  for (let i = 0; i < files.length; i++) {
    await dbObjectPut(keys[i], await fsp.readFile(files[i]));
    copied++;
    if (copied % 100 === 0) console.log(`copied ${copied}`);
  }
  let verified = 0, bad = 0;
  for (let i = 0; i < files.length; i++) {
    const [rows] = await conn.query("SELECT data FROM yaamur_storage_objects WHERE objectKey = ? ORDER BY chunkNo", [keys[i]]);
    const db = Buffer.concat((rows as { data: Buffer }[]).map(r => r.data));
    if (db.equals(await fsp.readFile(files[i]))) verified++; else { bad++; console.log("MISMATCH", keys[i]); }
  }
  const [[cnt]] = (await conn.query("SELECT COUNT(DISTINCT objectKey) AS n, ROUND(SUM(LENGTH(data))/1048576,1) AS mb FROM yaamur_storage_objects")) as any;
  console.log(`copied ${copied}, verified identical ${verified}, mismatched ${bad}; table objects ${cnt.n}, ${cnt.mb} MB`);
  await conn.end();
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
