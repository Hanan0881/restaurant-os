// Restaurant OS local node supervisor (B1). Postgres + PostgREST + auth shim + HTTPS proxy (8443) ko chalata, dekhta aur band karta hai.
// node supervisor.mjs setup [--pg-src <PG folder>] [--postgrest-zip <zip>]   (ek baar)
// node supervisor.mjs start      (foreground mein chalta rehta hai, Ctrl+C se saaf band)
// node supervisor.mjs stop | status | keys | adduser --email .. --password .. --role .. --restaurant ..
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import http from "node:http";
import https from "node:https";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXE = process.platform === "win32" ? ".exe" : "";
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : d; };
const ROOT = arg("--home", process.env.ROS_HOME || "C:\\restaurant-os-local");
const PORT = { pg: 54329, rest: 3001, shim: 9999, proxy: 8443 };
const D = { pg: path.join(ROOT, "pg"), data: path.join(ROOT, "data"), rest: path.join(ROOT, "postgrest"), logs: path.join(ROOT, "logs"), run: path.join(ROOT, "run") };
const CFG = path.join(ROOT, "config.json"), INFO = path.join(D.run, "supervisor.json"), STOPF = path.join(D.run, "stop");
const DBURL = `postgres://postgres@127.0.0.1:${PORT.pg}/rest`;
const pgbin = (n) => path.join(D.pg, "bin", n + EXE);
const ex = fs.existsSync;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hide = { windowsHide: true };
// HTTPS proxy (phones ke liye). https-proxy.mjs aur certs dono ho tabhi chalta hai, warna chhod diya jata hai.
const CERTS = process.env.ROS_CERTS || "C:\\restaurant-os-certs";
const PROXY_FILE = path.join(HERE, "https-proxy.mjs");
const proxyEnabled = () => ex(PROXY_FILE) && ex(path.join(CERTS, "server.crt")) && ex(path.join(CERTS, "server.key"));
const proxyHealth = () => new Promise((res) => { const q = https.get({ host: "127.0.0.1", port: PORT.proxy, path: "/healthz", rejectUnauthorized: false, timeout: 3000 }, (r) => { let b = ""; r.on("data", (c) => (b += c)); r.on("end", () => { try { res(JSON.parse(b)); } catch { res(null); } }); }); q.on("error", () => res(null)); q.on("timeout", () => { q.destroy(); res(null); }); });

function log(m) {
  const l = `${new Date().toISOString()} ${m}`; console.log(l);
  try { fs.mkdirSync(D.logs, { recursive: true }); fs.appendFileSync(path.join(D.logs, "supervisor.log"), l + "\n"); } catch {}
}
function die(m) { log("STOP: " + m); process.exit(1); }
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const tcpUp = (port) => new Promise((res) => { const s = net.connect({ port, host: "127.0.0.1" }); s.on("connect", () => { s.destroy(); res(true); }); s.on("error", () => res(false)); s.setTimeout(1500, () => { s.destroy(); res(false); }); });
const httpStatus = (port) => new Promise((res) => { const q = http.get({ host: "127.0.0.1", port, path: "/", timeout: 8000 }, (r) => { r.resume(); res(r.statusCode); }); q.on("error", () => res(0)); q.on("timeout", () => { q.destroy(); res(0); }); });
async function waitFor(fn, ms, label) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return; await sleep(500); } throw new Error(`${label} ${ms / 1000} second mein tayyar nahi hua`); }
// pipe ke bina chalao. Postgres ka background process pipe pakad leta hai aur call kabhi khatam nahi hoti (Phase 0 ki seekh).
const runQuiet = (file, args) => spawnSync(file, args, { stdio: "ignore", ...hide }).status;
const pgReady = () => runQuiet(pgbin("pg_isready"), ["-h", "127.0.0.1", "-p", String(PORT.pg)]) === 0;
const psql = (sql, db = "postgres") => spawnSync(pgbin("psql"), ["-h", "127.0.0.1", "-p", String(PORT.pg), "-U", "postgres", "-d", db, "-At", "-q", "-c", sql], { encoding: "utf8", ...hide });

function loadCfg() {
  let c = readJson(CFG);
  if (!c) { c = { pgPassword: crypto.randomBytes(16).toString("hex"), jwtSecret: crypto.randomBytes(32).toString("hex") }; fs.mkdirSync(ROOT, { recursive: true }); fs.writeFileSync(CFG, JSON.stringify(c, null, 2)); }
  return c;
}

function setup() {
  const src = arg("--pg-src", "C:\\Program Files\\PostgreSQL\\19-restore-test");
  let zip = arg("--postgrest-zip");
  for (const d of Object.values(D)) fs.mkdirSync(d, { recursive: true });
  if (!ex(pgbin("initdb"))) {
    for (const d of ["bin", "lib", "share"]) {
      if (!ex(path.join(src, d))) die(`${path.join(src, d)} nahi mila (--pg-src sahi do)`);
      log(`copy ${d} ...`); fs.cpSync(path.join(src, d), path.join(D.pg, d), { recursive: true });
    }
  }
  if (!ex(pgbin("initdb"))) die("copy ke baad bin\\initdb nahi mila");
  const prExe = path.join(D.rest, "postgrest" + EXE);
  if (!ex(prExe)) {
    if (!zip) { // Downloads mein v16.8 ka zip dhoondo
      const dl = path.join(os.homedir(), "Downloads");
      const f = ex(dl) ? fs.readdirSync(dl).filter((n) => /^postgrest-v16\.8.*\.zip$/i.test(n)).map((n) => path.join(dl, n)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs) : [];
      zip = f[0];
    }
    if (!zip || !ex(zip)) die("PostgREST v16.8 ka zip nahi mila. Downloads mein postgrest-v16.8-windows-x86-64.zip rakho ya --postgrest-zip do.");
    if (/v18/i.test(path.basename(zip))) die("v18 mat lo: uski Windows zip mein libbotan-3.dll nahi hoti aur wo chupchap gir jata hai. v16.8 lo.");
    log("PostgREST zip kholta hoon ...");
    const q = (s) => s.replace(/'/g, "''");
    const r = spawnSync("powershell", ["-NoProfile", "-Command", `Expand-Archive -LiteralPath '${q(zip)}' -DestinationPath '${q(D.rest)}' -Force`], { stdio: "inherit", ...hide });
    if (r.status !== 0 || !ex(prExe)) die("zip khulne ke baad postgrest.exe nahi mila");
  }
  if (!ex(path.join(D.data, "PG_VERSION"))) {
    log("initdb (ek baar, lagbhag 15 second) ...");
    if (runQuiet(pgbin("initdb"), ["-D", D.data, "-U", "postgres", "-A", "trust", "-E", "UTF8", "--locale=C"]) !== 0) die("initdb fail");
  }
  loadCfg();
  log(`setup poora. Folder: ${ROOT}`);
}

let stopping = false; const kids = {}; let timers = [];
const saveInfo = () => { try { fs.writeFileSync(INFO, JSON.stringify({ pid: process.pid, kids: Object.fromEntries(Object.entries(kids).map(([k, v]) => [k, v.proc?.pid])) })); } catch {} };

function pgStart() {
  const st = runQuiet(pgbin("pg_ctl"), ["start", "-D", D.data, "-o", `-p ${PORT.pg} -c listen_addresses=127.0.0.1`, "-l", path.join(D.logs, "pg.log"), "-w", "-t", "60"]);
  return st === 0;
}

function launch(name, file, args, env) {
  const k = (kids[name] ||= { restarts: [] });
  Object.assign(k, { file, args, env });
  const fd = fs.openSync(path.join(D.logs, `${name}.log`), "a");
  const c = spawn(file, args, { stdio: ["ignore", fd, fd], env: { ...process.env, ...env }, ...hide });
  fs.closeSync(fd);
  k.proc = c; saveInfo(); log(`${name} chala (pid ${c.pid})`);
  c.on("error", (e) => log(`${name} start error: ${e.message}`));
  c.on("exit", (code) => { if (!stopping) { log(`${name} band ho gaya (code ${code})`); crashed(name, () => launch(name, k.file, k.args, k.env)); } });
}
function crashed(name, again) {
  const k = (kids[name] ||= { restarts: [] }); const now = Date.now();
  k.restarts = k.restarts.filter((t) => now - t < 60000); k.restarts.push(now);
  if (k.restarts.length > 5) { log(`ERROR: ${name} 60 second mein 5 se zyada baar gira. Sab band kar raha hoon. Logs: ${D.logs}`); process.exitCode = 1; shutdown(); return; }
  setTimeout(() => { if (!stopping) again(); }, 2000);
}

function shutdown() {
  if (stopping) return; stopping = true; timers.forEach(clearInterval); log("band kar raha hoon ...");
  for (const [n, k] of Object.entries(kids)) { try { k.proc?.kill(); } catch {} }
  if (ex(path.join(D.data, "postmaster.pid"))) runQuiet(pgbin("pg_ctl"), ["stop", "-D", D.data, "-m", "fast", "-w", "-t", "30"]);
  fs.rmSync(INFO, { force: true }); fs.rmSync(STOPF, { force: true }); log("band ho gaya."); setTimeout(() => process.exit(), 300);
}

async function start() {
  if (!ex(pgbin("initdb")) || !ex(path.join(D.data, "PG_VERSION")) || !ex(path.join(D.rest, "postgrest" + EXE))) die("pehle setup chalao: node supervisor.mjs setup");
  const old = readJson(INFO); if (old && alive(old.pid)) die(`supervisor pehle se chal raha hai (pid ${old.pid})`);
  if (!ex(path.join(HERE, "node_modules", "pg"))) die("local-node mein npm install chalao (pg library chahiye)");
  const cfg = loadCfg();
  const useProxy = proxyEnabled();
  for (const [n, p] of [["PostgREST", PORT.rest], ["auth shim", PORT.shim], ...(useProxy ? [["HTTPS proxy", PORT.proxy]] : [])]) if (await tcpUp(p)) die(`port ${p} pehle se kisi ne le rakha hai (${n})`);
  fs.rmSync(STOPF, { force: true }); fs.writeFileSync(INFO, JSON.stringify({ pid: process.pid, kids: {} }));
  process.on("SIGINT", shutdown); process.on("SIGTERM", shutdown); process.on("SIGBREAK", shutdown);
  process.on("uncaughtException", (e) => { log("ERROR: " + (e.stack || e)); process.exitCode = 1; shutdown(); });
  try {
    if (pgReady()) log("Postgres pehle se chal raha hai, wahi use karunga");
    else { log("Postgres chala raha hoon ..."); if (!pgStart()) { const t = ex(path.join(D.logs, "pg.log")) ? fs.readFileSync(path.join(D.logs, "pg.log"), "utf8").split("\n").slice(-15).join("\n") : ""; throw new Error("Postgres start nahi hua. pg.log ke aakhri lines:\n" + t); } }
    await waitFor(async () => pgReady(), 60000, "Postgres");
    if (!psql("select 1 from pg_database where datname='rest'").stdout.trim()) {
      const r = psql("create database rest template template0 encoding 'UTF8' lc_collate 'C' lc_ctype 'C'"); if (r.status !== 0) throw new Error("create database fail: " + r.stderr);
    }
    log("baseline + migrations ...");
    if (spawnSync(process.execPath, [path.join(HERE, "migrate.mjs"), "--url", DBURL], { stdio: "inherit", ...hide }).status !== 0) throw new Error("migrate fail");
    const pw = psql(`alter role authenticator password '${cfg.pgPassword}'`); if (pw.status !== 0) throw new Error("authenticator password set nahi hua: " + pw.stderr);
    const conf = path.join(ROOT, "pgrst.conf");
    fs.writeFileSync(conf, [`db-uri = "postgres://authenticator:${cfg.pgPassword}@127.0.0.1:${PORT.pg}/rest"`, `db-schemas = "public"`, `db-anon-role = "anon"`, `server-host = "127.0.0.1"`, `server-port = ${PORT.rest}`, `jwt-secret = "${cfg.jwtSecret}"`, ""].join("\n"));
    launch("postgrest", path.join(D.rest, "postgrest" + EXE), [conf], { PATH: path.join(D.pg, "bin") + path.delimiter + (process.env.PATH || "") });
    await waitFor(async () => { const s = await httpStatus(PORT.rest); return s > 0 && s < 500; }, 30000, "PostgREST");
    launch("shim", process.execPath, [path.join(HERE, "auth-shim", "server.mjs")], { DATABASE_URL: DBURL, JWT_SECRET: cfg.jwtSecret });
    await waitFor(() => tcpUp(PORT.shim), 20000, "auth shim");
    if (useProxy) {
      launch("proxy", process.execPath, [PROXY_FILE], { CERT_DIR: CERTS, PROXY_PORT: String(PORT.proxy) });
      await waitFor(async () => (await proxyHealth())?.ok === true, 20000, "HTTPS proxy");
    } else log(`HTTPS proxy chalu nahi kiya (https-proxy.mjs ya certs ${CERTS} nahi mile)`);
  } catch (e) { log("ERROR: " + e.message); process.exitCode = 1; return shutdown(); }
  let pgFails = 0;
  timers.push(setInterval(() => { if (ex(STOPF)) return shutdown(); }, 1000));
  timers.push(setInterval(() => {
    if (stopping) return;
    if (pgReady()) { pgFails = 0; return; }
    if (++pgFails >= 3) { pgFails = 0; log("Postgres jawab nahi de raha, dobara chala raha hoon"); crashed("postgres", () => { if (!pgStart()) log("ERROR: Postgres dobara start nahi hua"); }); }
  }, 5000));
  log(`TAYYAR: Postgres ${PORT.pg}, PostgREST ${PORT.rest}, auth shim ${PORT.shim}${useProxy ? `, HTTPS proxy ${PORT.proxy}` : ""}. Band karne ke liye Ctrl+C.`);
}

async function stopCmd() {
  const info = readJson(INFO);
  if (info && alive(info.pid)) {
    fs.mkdirSync(D.run, { recursive: true }); fs.writeFileSync(STOPF, "1");
    for (let i = 0; i < 40; i++) { await sleep(500); if (!alive(info.pid)) { log("supervisor band ho gaya."); return; } }
    die("supervisor 20 second mein band nahi hua");
  }
  for (const pid of Object.values(info?.kids || {})) if (pid && alive(pid)) { try { process.kill(pid); } catch {} }
  if (ex(path.join(D.data, "postmaster.pid"))) runQuiet(pgbin("pg_ctl"), ["stop", "-D", D.data, "-m", "fast", "-w", "-t", "30"]);
  fs.rmSync(INFO, { force: true }); fs.rmSync(STOPF, { force: true }); log("kuch chal nahi raha tha ya saaf kar diya.");
}

async function status() {
  const info = readJson(INFO);
  console.log(`supervisor : ${info && alive(info.pid) ? "chal raha hai (pid " + info.pid + ")" : "band"}`);
  console.log(`postgres   : ${ex(pgbin("pg_isready")) && pgReady() ? "tayyar" : "nahi"} (port ${PORT.pg})`);
  const s = await httpStatus(PORT.rest); console.log(`postgrest  : ${s ? "http " + s : "nahi"} (port ${PORT.rest})`);
  console.log(`auth shim  : ${(await tcpUp(PORT.shim)) ? "chal raha hai" : "nahi"} (port ${PORT.shim})`);
  const h = await proxyHealth(); console.log(`https proxy: ${h?.ok ? "chal raha hai" : "nahi"} (port ${PORT.proxy}${h?.ok ? ", app: " + (h.app ? "haan" : "nahi") : ""})`);
}

const cmd = process.argv[2];
if (cmd === "setup") setup();
else if (cmd === "start") await start();
else if (cmd === "stop") await stopCmd();
else if (cmd === "status") await status();
else if (cmd === "keys") process.exit(spawnSync(process.execPath, [path.join(HERE, "auth-shim", "keys.mjs"), "--secret", loadCfg().jwtSecret], { stdio: "inherit" }).status ?? 1);
else if (cmd === "adduser") process.exit(spawnSync(process.execPath, [path.join(HERE, "auth-shim", "adduser.mjs"), "--url", DBURL, ...process.argv.slice(3)], { stdio: "inherit" }).status ?? 1);
else { console.log("istemal: node supervisor.mjs setup | start | stop | status | keys | adduser --email .. --password .. --role .. --restaurant .."); process.exit(cmd ? 2 : 0); }
