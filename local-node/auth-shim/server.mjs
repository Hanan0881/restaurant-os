// Local auth shim: supabase-js ke liye /auth/v1 (login, refresh, user) + /rest/v1 ko PostgREST par forward karta hai.
// Env: DATABASE_URL, JWT_SECRET (PostgREST ke jwt-secret jaisa), POSTGREST_URL (default http://127.0.0.1:3001), PORT (9999), HOST (127.0.0.1)
import http from "node:http";
import crypto from "node:crypto";
import pg from "pg";
import { signJwt, verifyJwt, verifyPassword } from "./lib.mjs";

const { DATABASE_URL, JWT_SECRET } = process.env;
if (!DATABASE_URL || !JWT_SECRET) { console.error("STOP: DATABASE_URL aur JWT_SECRET zaroori hain."); process.exit(2); }
const PGRST = new URL(process.env.POSTGREST_URL || "http://127.0.0.1:3001");
const PORT = Number(process.env.PORT || 9999), HOST = process.env.HOST || "127.0.0.1";
const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 3 });
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info, prefer, accept-profile, content-profile, range",
  "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "access-control-expose-headers": "content-range",
};
const send = (res, code, obj) => { res.writeHead(code, { ...CORS, "content-type": "application/json" }); res.end(obj === undefined ? "" : JSON.stringify(obj)); };
const readBody = (req) => new Promise((ok) => { let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => { try { ok(JSON.parse(d || "{}")); } catch { ok({}); } }); });
const userObj = (u) => ({ id: u.id, aud: "authenticated", role: "authenticated", email: u.email, app_metadata: { provider: "email" }, user_metadata: {}, created_at: u.created_at });

function issue(u) {
  const now = Math.floor(Date.now() / 1000);
  const access = signJwt({ aud: "authenticated", sub: u.id, role: "authenticated", email: u.email, session_id: crypto.randomUUID(), iat: now, exp: now + 3600, app_metadata: { provider: "email" }, user_metadata: {} }, JWT_SECRET);
  const refresh = signJwt({ typ: "refresh", sub: u.id, iat: now, exp: now + 30 * 86400 }, JWT_SECRET);
  return { access_token: access, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: refresh, user: userObj(u) };
}
const findUser = async (col, val) => (await pool.query(`select id, email, encrypted_password, created_at from auth.users where ${col} = $1`, [val])).rows[0];

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.method === "OPTIONS") { res.writeHead(204, CORS); return res.end(); }
  try {
    if (url.pathname === "/auth/v1/token" && req.method === "POST") {
      const grant = url.searchParams.get("grant_type"), body = await readBody(req);
      if (grant === "password") {
        const u = await findUser("lower(email)", String(body.email || "").toLowerCase());
        if (!u || !verifyPassword(String(body.password || ""), u.encrypted_password))
          return send(res, 400, { error: "invalid_grant", error_description: "Invalid login credentials" });
        return send(res, 200, issue(u));
      }
      if (grant === "refresh_token") {
        const p = verifyJwt(body.refresh_token, JWT_SECRET);
        if (!p || p.typ !== "refresh") return send(res, 400, { error: "invalid_grant", error_description: "Invalid Refresh Token" });
        const u = await findUser("id", p.sub);
        if (!u) return send(res, 400, { error: "invalid_grant", error_description: "User not found" });
        return send(res, 200, issue(u));
      }
      return send(res, 400, { error: "unsupported_grant_type" });
    }
    if (url.pathname === "/auth/v1/user" && req.method === "GET") {
      const p = verifyJwt((req.headers.authorization || "").replace(/^Bearer /i, ""), JWT_SECRET);
      if (!p || p.role !== "authenticated") return send(res, 401, { code: 401, msg: "invalid JWT" });
      const u = await findUser("id", p.sub);
      return u ? send(res, 200, userObj(u)) : send(res, 404, { msg: "user not found" });
    }
    if (url.pathname === "/auth/v1/logout" && req.method === "POST") return send(res, 204);
    if (url.pathname.startsWith("/rest/v1/")) {
      const path = url.pathname.slice("/rest/v1".length) + url.search;
      const headers = { ...req.headers, host: PGRST.host }; delete headers["content-length"]; delete headers.connection;
      const up = http.request({ hostname: PGRST.hostname, port: PGRST.port, path, method: req.method, headers }, (pr) => { res.writeHead(pr.statusCode, { ...pr.headers, ...CORS }); pr.pipe(res); });
      up.on("error", () => send(res, 502, { msg: "PostgREST nahi chal raha" }));
      return req.pipe(up);
    }
    send(res, 404, { msg: "not found" });
  } catch (e) { console.error(e); send(res, 500, { msg: "server error" }); }
}).listen(PORT, HOST, () => console.log(`auth-shim: http://${HOST}:${PORT}`));
