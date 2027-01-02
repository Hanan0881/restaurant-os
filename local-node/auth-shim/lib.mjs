import crypto from "node:crypto";
const b64u = (b) => Buffer.from(b).toString("base64url");
export function signJwt(payload, secret) {
  const h = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const p = b64u(JSON.stringify(payload));
  const s = crypto.createHmac("sha256", secret).update(h + "." + p).digest("base64url");
  return `${h}.${p}.${s}`;
}
export function verifyJwt(token, secret) {
  try {
    const [h, p, s] = String(token).split(".");
    if (!h || !p || !s) return null;
    const good = crypto.createHmac("sha256", secret).update(h + "." + p).digest();
    const got = Buffer.from(s, "base64url");
    if (good.length !== got.length || !crypto.timingSafeEqual(good, got)) return null;
    const payload = JSON.parse(Buffer.from(p, "base64url").toString());
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch { return null; }
}
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 32);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}
export function verifyPassword(pw, stored) {
  try {
    const [kind, saltHex, hashHex] = String(stored).split("$");
    if (kind !== "scrypt") return false;
    const want = Buffer.from(hashHex, "hex");
    const got = crypto.scryptSync(pw, Buffer.from(saltHex, "hex"), want.length);
    return crypto.timingSafeEqual(want, got);
  } catch { return false; }
}
