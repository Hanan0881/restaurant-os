// Local HTTPS proxy: phones ek hi address (https://<PC ka IP>:8443) se sab kuch pahunchte hain.
//   /auth/v1/*  aur  /rest/v1/*  -> auth shim (127.0.0.1:9999, wo khud PostgREST ko forward karta hai)
//   /healthz                     -> yahin se jawab
//   baaki sab                    -> Next.js app (127.0.0.1:3000), agar chal rahi ho
// Env (sab optional): PROXY_PORT (8443), PROXY_HOST (0.0.0.0), CERT_DIR (C:\restaurant-os-certs),
//                     API_URL (http://127.0.0.1:9999), APP_URL (http://127.0.0.1:3000)
import https from "node:https";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const PORT = Number(process.env.PROXY_PORT || 8443);
const HOST = process.env.PROXY_HOST || "0.0.0.0";
const CERT_DIR = process.env.CERT_DIR || "C:\\restaurant-os-certs";
const API = new URL(process.env.API_URL || "http://127.0.0.1:9999");
const APP = new URL(process.env.APP_URL || "http://127.0.0.1:3000");
const log = (...a) => console.log(new Date().toISOString(), ...a);

let tls;
try {
  tls = {
    cert: fs.readFileSync(path.join(CERT_DIR, "server.crt")),
    key: fs.readFileSync(path.join(CERT_DIR, "server.key")),
  };
} catch (e) {
  console.error(`certificate nahi padha ja saka (${CERT_DIR}\\server.crt aur server.key chahiye): ${e.message}`);
  process.exit(1);
}

const APP_MISSING_HTML =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  "<title>Restaurant OS</title><body style=\"font-family:sans-serif;padding:24px\">" +
  "<h2>Local server chal raha hai</h2><p>HTTPS aur database theek hain. App abhi is server par install nahi hui.</p></body>";

function forward(target, req, res, isApi) {
  const headers = {
    ...req.headers,
    "x-forwarded-proto": "https",
    "x-forwarded-host": req.headers.host || "",
  };
  const up = http.request(
    { hostname: target.hostname, port: target.port, method: req.method, path: req.url, headers },
    (ur) => {
      res.writeHead(ur.statusCode || 502, ur.headers);
      ur.pipe(res);
    }
  );
  up.setTimeout(30000, () => up.destroy(new Error("upstream timeout")));
  up.on("error", (e) => {
    if (res.headersSent) return res.destroy();
    if (isApi) {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "local api chal nahi raha", detail: e.message }));
    } else {
      res.writeHead(503, { "content-type": "text/html; charset=utf-8" });
      res.end(APP_MISSING_HTML);
    }
  });
  req.pipe(up);
}

function probe(target) {
  return new Promise((resolve) => {
    const r = http.request({ hostname: target.hostname, port: target.port, method: "HEAD", path: "/", timeout: 1500 }, (x) => {
      x.resume();
      resolve(true);
    });
    r.on("timeout", () => { r.destroy(); resolve(false); });
    r.on("error", () => resolve(false));
    r.end();
  });
}

const server = https.createServer(tls, async (req, res) => {
  const p = (req.url || "/").split("?")[0];
  if (p === "/healthz") {
    const [api, app] = await Promise.all([probe(API), probe(APP)]);
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    return res.end(JSON.stringify({ ok: true, proxy: "https", api, app }));
  }
  if (p.startsWith("/auth/v1/") || p.startsWith("/rest/v1/")) return forward(API, req, res, true);
  return forward(APP, req, res, false);
});

server.on("tlsClientError", (e) => log("tls client error:", e.code || e.message));
server.on("error", (e) => {
  console.error(e.code === "EADDRINUSE" ? `port ${PORT} pehle se busy hai` : `server error: ${e.message}`);
  process.exit(1);
});
server.listen(PORT, HOST, () => log(`https-proxy: https://${HOST}:${PORT}  (api -> ${API.host}, app -> ${APP.host})`));

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    log("https-proxy band ho raha hai");
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  });
}
