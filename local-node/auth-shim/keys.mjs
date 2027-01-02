// anon aur service_role keys banata hai (supabase-js ko anon key chahiye). node auth-shim/keys.mjs --secret <JWT_SECRET>
import { signJwt } from "./lib.mjs";
const i = process.argv.indexOf("--secret"); const s = i > -1 ? process.argv[i + 1] : process.env.JWT_SECRET;
if (!s) { console.error("STOP: --secret do."); process.exit(2); }
const exp = 2000000000;
console.log("ANON_KEY=" + signJwt({ role: "anon", iss: "local-node", exp }, s));
console.log("SERVICE_ROLE_KEY=" + signJwt({ role: "service_role", iss: "local-node", exp }, s));
