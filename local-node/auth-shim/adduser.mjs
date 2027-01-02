// Local staff user banata hai (auth.users + staff_members). Restaurant slug nahi mila to naya bana deta hai.
// node auth-shim/adduser.mjs --url postgres://... --email a@b.com --password XXXX --role cashier --restaurant r1 [--name "R1"]
import pg from "pg";
import { hashPassword } from "./lib.mjs";
const a = (n) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : undefined; };
const [url, email, password, role, slug] = [a("--url"), a("--email"), a("--password"), a("--role"), a("--restaurant")];
if (![url, email, password, role, slug].every(Boolean)) { console.error("STOP: --url --email --password --role --restaurant sab do."); process.exit(2); }
if (!["admin", "cashier", "waiter", "kitchen"].includes(role)) { console.error("STOP: role admin/cashier/waiter/kitchen mein se ho."); process.exit(2); }
const c = new pg.Client({ connectionString: url }); await c.connect();
try {
  await c.query("begin");
  let r = (await c.query("select id from public.restaurants where slug=$1", [slug])).rows[0];
  if (!r) r = (await c.query("insert into public.restaurants(name, slug) values ($1,$2) returning id", [a("--name") || slug, slug])).rows[0];
  const u = (await c.query("insert into auth.users(email, encrypted_password) values (lower($1), $2) returning id", [email, hashPassword(password)])).rows[0];
  await c.query("insert into public.staff_members(user_id, email, role, restaurant_id) values ($1,lower($2),$3,$4)", [u.id, email, role, r.id]);
  await c.query("commit");
  console.log(`user bana: ${email} (${role}) restaurant=${slug}`);
} catch (e) { await c.query("rollback"); console.error("ERROR:", e.message); process.exitCode = 1; }
finally { await c.end(); }
