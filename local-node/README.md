# Restaurant OS local node (PoC)

Ye folder sirf local node ke liye hai. `supabase/migrations` se alag rakha hai, taaki `supabase db push` ise live DB par na chalaye.

- `baseline/` : live schema ka structure (shim.sql pehle, phir baseline.sql)
- `migrations/` : live par lagi hui changes, numbered (0001, 0002, ...). Lagi hui file kabhi mat badlo, nayi banao.
- `migrate.mjs` : khaali DB par baseline + migrations lagata hai. `node migrate.mjs --url postgres://...`
- `auth-shim/` : local login (supabase-js compatible) + PostgREST proxy.
  - `keys.mjs` anon/service keys, `adduser.mjs` staff user, `server.mjs` shim server.

Setup: `npm install` (is folder mein), phir migrate, adduser, keys, server. Env: DATABASE_URL, JWT_SECRET (PostgREST ke jwt-secret jaisa).
