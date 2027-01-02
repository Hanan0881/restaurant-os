// Restaurant OS local node: cloud export (menu, tables, inventory) -> local Postgres.
// Default = DRY RUN (sab kuch chalta hai, phir rollback, kuch save nahi hota).
//   node import-menu.mjs --url postgres://postgres@127.0.0.1:54329/rest
//   node import-menu.mjs --url ... --apply                 (asli import, pehle backup file banti hai)
//   node import-menu.mjs --url ... --rollback <backup.json>
// Sirf local (127.0.0.1 / localhost) database par chalta hai. Cloud par kabhi nahi.
import pg from "pg";
import fs from "node:fs";
import path from "node:path";

const arg = (n) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : undefined; };
const has = (n) => process.argv.includes(n);
const RID = arg("--restaurant-id") || "a815ba52-0d6e-474f-bb34-13d63df403f3";
const url = arg("--url") || process.env.LOCAL_DATABASE_URL;
const dir = arg("--dir") || "C:\\restaurant-os-local\\import";
const apply = has("--apply");
const rollbackFile = arg("--rollback");
const noTriggers = has("--no-triggers");
const skipArg = arg("--skip-triggers"); // all, ya comma se tables: inventory,recipe_items (sirf user triggers, foreign keys chalti rehti hain)

// Foreign key ke hisaab se order (pehle parent, phir child)
const ORDER = [
  "restaurants", "restaurant_settings", "restaurant_guest_themes", "restaurant_dashboard_themes",
  "menu_categories", "menu_items", "menu_item_modifier_groups", "menu_item_modifier_options",
  "menu_deals", "menu_deal_items", "restaurant_tables", "inventory", "recipe_items",
];
const stop = (m, c = 2) => { console.error("STOP:", m); process.exit(c); };

if (!url) stop("--url ya LOCAL_DATABASE_URL do.");
let host = "";
try { host = new URL(url).hostname; } catch { stop("URL samajh nahi aaya."); }
if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) stop(`Ye local database nahi hai (host: ${host}). Ruk gaya.`);

function parseExport(text, name) {
  let t = text.replace(/^\uFEFF/, "").trim();
  if (!t.startsWith("{")) {
    const nl = t.indexOf("\n");
    if (nl < 0) throw new Error(`${name}: format samajh nahi aaya`);
    t = t.slice(nl + 1).trim();
    if (t.startsWith('"') && t.endsWith('"')) t = t.slice(1, -1).replace(/""/g, '"');
  }
  try { return JSON.parse(t); } catch (e) { throw new Error(`${name}: JSON padh nahi paya (${e.message}). File adhoori copy hui ho sakti hai.`); }
}

function loadExports() {
  if (!fs.existsSync(dir)) stop(`Folder nahi mila: ${dir}`);
  const files = fs.readdirSync(dir).filter((f) => /^export.*\.(json|csv|txt)$/i.test(f)).sort();
  if (!files.length) stop(`${dir} mein export*.csv ya export*.json nahi mili.`);
  const counts = {}; const data = {};
  for (const f of files) {
    const obj = parseExport(fs.readFileSync(path.join(dir, f), "utf8"), f);
    console.log("file    :", f);
    for (const [k, v] of Object.entries(obj)) {
      if (k === "counts") Object.assign(counts, v);
      else data[k] = v;
    }
  }
  for (const [k, n] of Object.entries(counts)) {
    if (!Array.isArray(data[k])) stop(`counts mein ${k} hai par uska data nahi mila.`);
    if (data[k].length !== Number(n)) stop(`${k}: counts ${n} hai par rows ${data[k].length} mili. File adhoori lagti hai.`);
  }
  for (const t of ORDER) {
    if (!Array.isArray(data[t])) stop(`${t} export mein nahi hai.`);
    if (counts[t] === undefined) stop(`${t} ka count export mein nahi hai.`);
  }
  for (const t of ORDER) {
    for (const r of data[t]) {
      const id = t === "restaurants" ? r.id : r.restaurant_id;
      if (id !== RID) stop(`${t} mein doosri restaurant ki row mili (${id}). Import ruk gaya.`);
    }
  }
  return data;
}

const client = new pg.Client({ connectionString: url });
const skipList = skipArg === "all" ? ORDER : skipArg ? skipArg.split(",").map((x) => x.trim()) : [];
for (const t of skipList) if (!ORDER.includes(t)) stop(`--skip-triggers: ${t} is import ki tables mein nahi hai.`);
async function setTriggers(on) { for (const t of skipList) await client.query(`alter table public.${t} ${on ? "enable" : "disable"} trigger user`); }

async function tableInfo(t) {
  const reg = `public.${t}`;
  const cols = (await client.query(
    "select attname from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped order by attnum", [reg])).rows.map((r) => r.attname);
  const pk = (await client.query(
    "select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indrelid = $1::regclass and i.indisprimary", [reg])).rows.map((r) => r.attname);
  return { cols, pk };
}
const q = (s) => `"${s}"`;
const whereRid = (t) => (t === "restaurants" ? "id" : "restaurant_id");
async function localCounts() {
  const out = {};
  for (const t of ORDER) out[t] = Number((await client.query(`select count(*) c from public.${t} where ${whereRid(t)} = $1`, [RID])).rows[0].c);
  return out;
}
async function insertRows(t, rows, upsert) {
  if (!rows.length) return 0;
  const { cols, pk } = await tableInfo(t);
  if (upsert && !pk.length) {
    await client.query(`delete from public.${t} where ${whereRid(t)} = $1`, [RID]);
    upsert = false;
    console.log(`note    : ${t} par primary key nahi hai, is restaurant ki purani rows hata kar cloud wali daali`);
  }
  let sql = `insert into public.${t} overriding system value select * from jsonb_populate_recordset(null::public.${t}, $1::jsonb)`;
  if (upsert) {
    if (!pk.length) throw new Error(`${t}: primary key nahi mili`);
    const sets = cols.filter((c) => !pk.includes(c)).map((c) => `${q(c)} = excluded.${q(c)}`);
    sql += ` on conflict (${pk.map(q).join(",")}) ` + (sets.length ? `do update set ${sets.join(", ")}` : "do nothing");
  }
  const sample = Object.keys(rows[0]);
  const extra = sample.filter((k) => !cols.includes(k)); const missing = cols.filter((c) => !sample.includes(c));
  if (extra.length) console.log(`warning : ${t}: cloud mein ye columns hain par local mein nahi (chhod diye): ${extra.join(", ")}`);
  if (missing.length) console.log(`warning : ${t}: local mein ye columns hain par export mein nahi (NULL/default): ${missing.join(", ")}`);
  return (await client.query(sql, [JSON.stringify(rows)])).rowCount;
}
async function fixSequences() {
  for (const t of ORDER) {
    const cols = (await client.query(
      "select attname from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped", [`public.${t}`])).rows.map((r) => r.attname);
    for (const c of cols) {
      const seq = (await client.query("select pg_get_serial_sequence($1, $2) s", [`public.${t}`, c])).rows[0].s;
      if (!seq) continue;
      const mx = (await client.query(`select max(${q(c)}) m from public.${t}`)).rows[0].m;
      if (mx === null) continue;
      await client.query("select setval($1::regclass, $2, true)", [seq, mx]);
      console.log(`sequence: ${t}.${c} -> ${mx}`);
    }
  }
}

await client.connect();
let code = 0;
try {
  await client.query("select pg_advisory_lock(727002)");
  if (!(await client.query("select to_regclass('public.menu_items') t")).rows[0].t)
    throw new Error("menu_items table nahi mili. Pehle supervisor start chalao taaki migrations lag jayen.");

  if (rollbackFile) {
    const bk = JSON.parse(fs.readFileSync(rollbackFile, "utf8").replace(/^\uFEFF/, ""));
    await client.query("begin");
    if (noTriggers) await client.query("set local session_replication_role = replica");
    await setTriggers(false);
    for (const t of [...ORDER].reverse()) await client.query(`delete from public.${t} where ${whereRid(t)} = $1`, [RID]);
    for (const t of ORDER) console.log(`restore : ${t} ${await insertRows(t, bk[t] || [], false)}`);
    await setTriggers(true);
    await client.query("commit");
    console.log("rollback ho gaya (backup wapas lag gaya).");
  } else {
    const data = loadExports();
    let changed = 0;
    for (const r of data.restaurant_tables) if (r.status !== "Available") { r.status = "Available"; changed++; }
    console.log(`note    : ${changed} table(s) ka status Available kiya (local mein unke order nahi hain)`);

    const clash = (await client.query("select id from public.restaurants where slug = $1 and id <> $2", [data.restaurants[0].slug, RID])).rows;
    if (clash.length) throw new Error(`Local DB mein isi slug (${data.restaurants[0].slug}) ki doosri restaurant hai (id ${clash[0].id}). Pehle uska faisla karo, import ruk gaya.`);

    const before = await localCounts();
    console.log("local abhi:", JSON.stringify(before));

    let backupPath = null;
    if (apply) {
      const bk = {};
      for (const t of ORDER) bk[t] = (await client.query(`select to_jsonb(t) j from public.${t} t where ${whereRid(t)} = $1`, [RID])).rows.map((r) => r.j);
      const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
      backupPath = path.join(dir, `backup-${stamp}.json`);
      fs.writeFileSync(backupPath, JSON.stringify(bk));
      console.log("backup  :", backupPath);
    }

    await client.query("begin");
    try {
      if (noTriggers) await client.query("set local session_replication_role = replica");
      if (skipList.length) console.log(`note    : user triggers band (sirf is transaction mein): ${skipList.join(", ")}`);
      await setTriggers(false);
      for (const t of ORDER) console.log(`import  : ${t} ${await insertRows(t, data[t], true)} row(s)`);
      await setTriggers(true);
      if (apply) await fixSequences();
      const after = await localCounts();
      for (const t of ORDER) if (after[t] < data[t].length) throw new Error(`${t}: import ke baad ginti kam (${after[t]} < ${data[t].length})`);
      console.log("local baad:", JSON.stringify(after));
      if (apply) { await client.query("commit"); console.log("\nAPPLY ho gaya. Backup:", backupPath); }
      else { await client.query("rollback"); console.log("\nDRY RUN theek raha. Kuch save nahi hua. Asli import ke liye --apply lagao."); }
    } catch (e) { await client.query("rollback"); throw e; }
  }
} catch (e) {
  try { await client.query("rollback"); } catch {}
  console.error("ERROR:", e.message); code = 1;
} finally {
  await client.end();
}
process.exit(code);
