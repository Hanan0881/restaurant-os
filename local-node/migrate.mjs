// Restaurant OS local node: baseline + numbered migrations runner.
// Use:  node migrate.mjs --url postgres://postgres@127.0.0.1:5433/rest
// Har migration apni transaction mein chalti hai. Jo pehle lag chuki hai wo dobara nahi chalti.
// Lagi hui file ka content badla to runner ruk jata hai (checksum check).
import pg from "pg";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (n) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : undefined; };
const url = arg("--url") || process.env.LOCAL_DATABASE_URL;
if (!url) { console.error("STOP: --url ya LOCAL_DATABASE_URL do."); process.exit(2); }
const baselineDir = arg("--baseline-dir") || path.join(here, "baseline");
const migDir = arg("--migrations-dir") || path.join(here, "migrations");
const sha = (t) => crypto.createHash("sha256").update(t).digest("hex");
const read = (f) => fs.readFileSync(f, "utf8");

const client = new pg.Client({ connectionString: url });
await client.connect();
let code = 0;
try {
  await client.query("select pg_advisory_lock(727001)");
  await client.query(`create table if not exists public.local_schema_migrations (
    id text primary key, checksum text not null, applied_at timestamptz not null default now())`);
  const applied = new Map((await client.query("select id, checksum from public.local_schema_migrations")).rows.map(r => [r.id, r.checksum]));

  async function runTx(id, sql) {
    const checksum = sha(sql);
    try {
      await client.query("begin");
      await client.query(sql);
      await client.query("insert into public.local_schema_migrations(id, checksum) values ($1,$2)", [id, checksum]);
      await client.query("commit");
      console.log("applied :", id);
    } catch (e) {
      await client.query("rollback");
      throw new Error(`${id} fail hui (rollback ho gaya): ${e.message}`);
    }
  }

  // 1) baseline (sirf khaali DB par)
  if (!applied.has("baseline")) {
    const existing = (await client.query("select to_regclass('public.orders') as t")).rows[0].t;
    if (existing) throw new Error("public.orders pehle se hai par baseline record nahi. Ye khaali DB nahi lagta, isliye ruk gaya.");
    const shim = read(path.join(baselineDir, "shim.sql"));
    const base = read(path.join(baselineDir, "baseline.sql"));
    await runTx("baseline", shim + "\n" + base);
  } else console.log("skip    : baseline (pehle se laga hai)");

  // 2) numbered migrations
  const files = fs.existsSync(migDir) ? fs.readdirSync(migDir).filter(f => f.endsWith(".sql")).sort() : [];
  for (const f of files) {
    const id = f.replace(/\.sql$/, "");
    const sql = read(path.join(migDir, f));
    if (applied.has(id)) {
      if (applied.get(id) !== sha(sql)) throw new Error(`${id}: file badal gayi hai lekin pehle lag chuki hai. Purani migration mat badlo, nayi file banao.`);
      console.log("skip    :", id);
      continue;
    }
    await runTx(id, sql);
  }
  console.log("done.");
} catch (e) {
  console.error("ERROR:", e.message); code = 1;
} finally {
  await client.end();
}
process.exit(code);
