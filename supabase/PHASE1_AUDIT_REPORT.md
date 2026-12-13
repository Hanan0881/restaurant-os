# Phase 1 multi-restaurant tenancy — implementation and audit report

Report date: 2026-12-09 (Asia/Karachi)

## Status

**STAGING ACCEPTANCE REPORTED; PRODUCTION ROLLOUT NOT PREPARED FOR EXECUTION.** The user reports that the migration and all planned staging checks have now been completed. The assistant received the tenant-isolation SQL Editor result explicitly reporting PASS, a completed staging order, and successful staging branding save. The user then confirmed the remaining staging checks were complete. Their individual outputs were not all captured, so the broader functional checklist is recorded as user-reported rather than independently verified. No production SQL, migration, deployment, credential, table, policy, or setting was changed. The original production-referencing `.env.local` was not modified.

The staging project reference supplied for this work is `aqnkooaumbmrvrstdvey`; production is `qaxsytzaooeygymzgidt`. No staging database URL/token/connection configuration was available locally. The only configured local Supabase URL was the production project, so no Supabase CLI/SQL operation or intentional database connection was made. The local PostgreSQL installation is incomplete (`initdb` cannot find `share/postgres.bki`), so a disposable local database could not be started for SQL execution.

## Pre-migration evidence supplied by the user

The user confirmed the SQL Editor URL contains staging reference `aqnkooaumbmrvrstdvey`. The administrator, row-count, order/payment, and QR results below were run there. The first migration attempt stopped during the order-reference validation; subsequent staging isolation and application checks were reported successful as described below.

- Initial Super Admin: `alhananyasir5@gmail.com`; the supplied row was `role=admin`, `can_manage_admins=true`, assigned at `2026-11-26 09:44:26.703455+00`.
- QR tables: 9 total, 9 non-null QR tokens, 9 distinct QR tokens.
- Row counts: customers 1; guest_requests 42; inventory 3; inventory_transactions 148; menu_deal_items 4; menu_deals 1; menu_item_modifier_groups 1; menu_item_modifier_options 2; menu_items 9; order_items 249; order_number_counters 20; orders 136; recipe_items 4; restaurant_settings 1; restaurant_tables 9; staff_activity 807; staff_members 6; table_sessions 45.
- Order breakdown supplied: 136 orders total (130 Completed, 5 Cancelled, 1 Pending); the total of listed `total_amount` values is Rs 279,395.00. Payment fields are on the orders rows; no separate payment table was identified.

## Migration review and corrections

Reviewed the complete `20261207120000_multi_restaurant_tenancy.sql` against the saved schema-only backup and repository migrations.

- Added `orders` and `order_items` to tenant-column creation/backfill; both had been omitted in an earlier version, which would have made order RLS/backfill fail.
- Wrapped the migration in `BEGIN` / `COMMIT` and retained the 10-second lock timeout. The migration is transactional; there is no destructive `DROP TABLE`, `TRUNCATE`, cascade, or deletion of application rows.
- Kept the existing installation in `legacy-restaurant`, retained the explicit verified Super Admin email, and require a unique match in both `staff_members` and `auth.users`. A normalized-email duplicate precheck now fails safely before the unique index is created.
- Backfills ownership from parent records for orders, order items, recipes, deals, modifiers, sessions, requests, and inventory history. Relationship validation raises on cross-tenant references rather than silently moving/dropping history.
- Temporarily disables only the named business triggers needed for ownership-only backfills, and restores each recorded trigger mode on success or exception. This helper is transaction-local in `pg_temp`; business triggers are not intentionally left disabled.
- Corrected settings conversion to preserve `restaurant_settings.id` as its primary key, validate the known `CHECK ((id = 1))`, convert the `smallint` to `integer`, add/reseed an identity sequence, and add one settings row per restaurant.
- Counter migration checks nulls, negative values, and duplicate tenant/date/source keys before creating the composite primary key `(restaurant_id, order_date, source)`. Historical orders and order numbers are not rewritten.
- Order numbers are unique within a restaurant. The migration checks for duplicate `(restaurant_id, order_number)` pairs, then replaces the legacy global `orders_order_number_key` with `orders_restaurant_order_number_key`. This preserves historical order numbers and allows separate restaurants to use the same daily sequence. The user applied the equivalent guarded repair in staging after the old global constraint rejected a second tenant's generated number; the retry order then completed.
- RLS uses restrictive tenant-boundary policies on tenant tables, and `tenant_fill_and_validate()` checks tenant ownership and linked records on inserts, updates, and deletes. The Super Admin receives a tenant context only after a DB-verified, session-bound workspace switch; selection is recorded in `platform_access_audit` and expires after 12 hours.
- Restricted the restaurants registry to Super Admin reads. Existing policies on that registry are removed transactionally before the single Super Admin read policy is recreated, preventing an older permissive policy from widening access. Platform management writes are done through the server API after DB-verified Super Admin authorization and an audit entry.
- Protected `is_super_admin` from authenticated self-promotion or direct changes. Restaurant role assignment rejects a login already assigned to a different restaurant and cannot create additional restaurant administrator accounts through the ordinary role RPC.
- Added tenant predicates to the waiter table-status, kitchen prep-time, order-status, and inventory deduction SECURITY DEFINER RPCs. They use empty `search_path` settings and fully qualified app tables.
- Revoked authenticated execution of the unscoped underlying `deduct_inventory_for_order` SECURITY DEFINER worker. The application does not call it directly; tenant-checked wrappers and database triggers invoke it as the function owner.
- The first staging attempt reported 20 historical orders with the same `created_by` UUID but no matching `staff_members` row. Their table references existed; the orders had no session or customer reference. The corrected migration preserves those removed-staff IDs as immutable historical attribution, while still requiring assigned same-tenant staff for new or changed creator values. It does not delete orders or recreate the removed login.
- Scopes QR settings, menu item, and deal resolution to the restaurant owning the scanned table. Dynamic guest-order function rewriting now fails closed if the expected source fragments cannot be recognized or if tenant-scoped replacements are not present. QR menu access remains intentionally public to a person holding a valid table QR; the QR is a bearer token, not staff authentication.
- Storage upload remains restricted to the selected tenant's `product-images/<restaurant_id>/...` folder. Existing menu photos remain publicly readable, consistent with the existing public bucket; the migration does not move or delete them.
- Platform audit records are readable to the database-verified Super Admin under RLS, but not directly writable/deletable by authenticated users.

## Files prepared or modified

- Corrected migration: `supabase/migrations/20261207120000_multi_restaurant_tenancy.sql`
- Timestamped original snapshot made before the completion edits: `supabase/migrations/20261207120000_multi_restaurant_tenancy.sql.before-phase1-completion-20261209-010305.bak` (SHA-256 `3CF782999F31950AFC29CCC368E4631AB1C3B9A76FF4D947E04E517207EC7232`)
- Ready-to-paste staging copy: `supabase/PHASE1_STAGING_EXECUTION.sql` (SHA-256 `EB758998F7C9DA004DC76535FB9D30163748A9AB48C30D5B1D5B87C45B061A11`; byte-for-byte match with current migration, including tenant-scoped order-number uniqueness)
- Read-only row-count and schema postcheck: `supabase/PHASE1_POSTCHECK.sql`
- Two-tenant isolation test: `supabase/tests/tenant_isolation.sql`
- Rollback/recovery plan: `supabase/PHASE1_ROLLBACK_PLAN.md`
- Staging-only runbook: `supabase/PHASE1_MULTI_RESTAURANT.md`
- This report: `supabase/PHASE1_AUDIT_REPORT.md`
- Super Admin server API and workspace UI are in `src/app/api/super-admin/restaurants/route.ts`, `src/app/super-admin/super-admin-restaurants.tsx`, `src/components/app-shell.tsx`, and `src/components/app-sidebar.tsx`.

## Checks actually run

- **Passed:** `npx tsc --noEmit`.
- **Passed:** `npm run build` (Next.js 16.4.6 production build; includes its TypeScript pass).
- **Passed:** targeted ESLint on the two Super Admin files.
- **Failed:** full `npm run lint` reports 7 errors and 27 warnings. The errors are in existing, unrelated UI files: `src/app/kitchen/kitchen-display.tsx` (1), `src/app/orders/orders-client.tsx` (1), `src/app/pos/pos-client.tsx` (1), `src/components/kitchen-activity-notifications.tsx` (1), `src/components/order-arrival-toast.tsx` (1), and `src/components/waiter-activity-notifications.tsx` (2). They are `react-hooks/set-state-in-effect` errors; the kitchen display also has a `preserve-manual-memoization` warning. Those files were not changed for this tenancy task.
- **Structural only:** verified migration has one `BEGIN`, one `COMMIT`, balanced `$$` and `$backfill$` delimiters, and the staging copy hash matches the migration. This is not a SQL parser or database execution test.
- **Staging tenant isolation:** **PASS (user-provided SQL Editor output).** The result states both owners were isolated in both directions; ID-based access, QR menu separation, platform workspace scoping, and audit checks passed; test writes were rolled back.
- **Staging application workflows:** **reported complete by the user.** Separately confirmed in chat: a staging order completed and website branding saved successfully after adding a tenant filter. The user reports completing the rest of the functional checklist, but did not provide per-check logs for independent review.
- **Not run locally:** SQL parser/database execution or rollback rehearsal. `initdb` failed because PostgreSQL server support files are missing; no local database connection was intentionally made.

The Next.js build output reported that it loaded `.env.local` into its local build process. No credential values were displayed and no Supabase command/query was run. Because the configured URL targets production and build-time network activity was not independently monitored, I cannot certify that Next made zero outbound requests during the build; no database changes or deployment occurred.

## Staging acceptance record

The user reports completing the staging application checks for both restaurants, including restaurant and owner access, POS orders, separate order numbering, kitchen workflow, inventory deduction/restoration, menu features, QR ordering, settings/branding, and Super Admin workspace operations. The staging order-number constraint error exposed a missing schema change: the initial staging database had the legacy global `UNIQUE (order_number)` constraint. The user confirmed no existing cross-restaurant duplicates, applied a guarded staging repair to use `(restaurant_id, order_number)`, and then confirmed the test order completed. That correction is now included in both local migration copies for any future rollout.

Because the production environment was not accessed and individual output for every functional check was not supplied, this acceptance record is based on user confirmation plus the explicit isolation-test result. It is sufficient to proceed with **production rollout preparation**, not to claim any production deployment or database change.

## Backup and security notes

The existing `FINAL-BACKUP-AUDIT.txt` reports the full PostgreSQL archive is non-empty and readable by `pg_restore --list`, and that source-code and 22 Storage-file hash checks passed. The audit overall status is **NEEDS ATTENTION** because the archive header says 985 TOC entries while `pg_restore --list` showed 978, and some Supabase Auth/provider, deployment, Edge Function, Realtime, and other service settings are inaccessible. No database restore rehearsal was performed. Take a fresh production-specific backup and verify recoverability before any production migration.

The prior backup audit also records that a production server-side secret appeared in an earlier tool output. This work did not reproduce, use, or rotate it. Treat it as compromised and rotate it privately in the authorized Supabase/Vercel settings before any future production rollout; no production credential changes were made here.

## Acceptance decision

Staging acceptance is **reported complete by the user**, and the explicit two-tenant isolation result passed. Production rollout is **not ready to execute**: the local database backup audit is `NEEDS ATTENTION`, production/preview Vercel environment scopes have not been independently checked, local files include uncommitted staging fixes and unrelated CLI/UI changes, and the branch has not been reviewed as a final production release. Before production authorization, obtain a fresh verified production backup, resolve or explicitly accept the existing dump TOC discrepancy, verify Vercel Production and Preview target refs without revealing secrets, finalize/review and push the migration fix, and confirm a recovery window. No production change has been made.
