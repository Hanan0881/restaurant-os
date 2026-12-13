# Phase 1 tenancy migration — staging only

## Current result

The user reports that the tenancy migration and all Phase 1 functional checks have now passed in staging. The tenant-isolation SQL Editor result explicitly reported PASS, an order completed after the order-number constraint repair, and website branding saved after the app fix. Individual outputs for the full functional checklist were not all captured. Production (`qaxsytzaooeygymzgidt`) has not been changed. The intended staging project is `aqnkooaumbmrvrstdvey`.

The user supplied pre-migration results for 18 tables, 9 unique table QR tokens, the existing administrator row, and an order/payment breakdown from project `aqnkooaumbmrvrstdvey`. The baseline is recorded in `PHASE1_AUDIT_REPORT.md`.

## Safe staging sequence

1. Open the Supabase Dashboard and confirm the project reference is **`aqnkooaumbmrvrstdvey`** before opening SQL Editor. If the reference is `qaxsytzaooeygymzgidt`, stop: that is production.
2. Before any future production rollout, take a fresh, production-specific database backup/snapshot and verify it. The local full dump was verified readable by `pg_restore --list`, but it is dated 2026-12-08, the separate backup audit is `NEEDS ATTENTION`, the dump's TOC count discrepancy remains unresolved, and no restore rehearsal was completed.
3. Run `PHASE1_PRECHECK.sql` in staging. Save the results. Expected baseline values from the supplied snapshot are listed in `PHASE1_POSTCHECK.sql`; do not assume they match staging until you compare them.
4. In the same confirmed staging project, paste and run the complete contents of `PHASE1_STAGING_EXECUTION.sql` once. It is a copy of the transactional migration. It explicitly starts a transaction and commits only after every step succeeds. If any statement errors, do not run fragments or proceed to the app test; keep the error and the failed transaction state for review.
5. Run `PHASE1_POSTCHECK.sql` in staging. Check that expected row counts and the order/payment breakdown still match; QR values remain 9/9/9; every tenant column is populated; and exactly the verified initial account is the Super Admin.
6. Deploy/configure the application against staging only, using staging credentials stored in the deployment's protected environment settings. The current local `.env.local` was found to target production and was not used or changed.
7. Create a second staging restaurant and separate owner login in the Super Admin workspace. Give both tenants at least one menu item, a table/QR, and an order. The owner login must exist in Supabase Auth before assigning its restaurant role.
8. Run `tests/tenant_isolation.sql` with `psql` connected to staging as the database owner. It is a `psql` script, not SQL Editor text; it rolls back its test transaction. It verifies bidirectional read/update isolation, same-login assignment denial, public QR menu separation, and explicit/audited Super Admin tenant selection. It requires a Restaurant Owner for both tenants and real menu/table/order fixtures.
9. The user reports completing the POS, kitchen, inventory, menu, QR, table visit, settings/branding, activation/deactivation, and order-numbering checks in staging. Retain the SQL Editor PASS and workflow evidence with the release record.

## Isolation model

- Existing rows are assigned to one `legacy-restaurant`; row IDs and business records are retained.
- Staff logins are unique by normalized email and existing staff rows keep their role. The configured bootstrap email is `alhananyasir5@gmail.com`, selected explicitly and checked against both `staff_members` and `auth.users`.
- The platform Super Admin is database-flagged. Its workspace selection is stored per authenticated session, expires after 12 hours, and is audited. Without a selected workspace, it has no tenant data context but can see the restaurant registry and its own staff profile.
- Restaurant staff receive a database-resolved active tenant. Tenant RLS policies are restrictive, and a validation trigger checks tenant relationships on writes/deletes. Super Admin API writes use a server-only Supabase service key after checking the user's verified database flag and recording an audit event.
- A QR code remains a public bearer credential for public menu access. QR menu and order routines scope item/deal/settings lookups to the restaurant owning that QR. Public QR access is not staff authentication.
- `product-images` remains a public-read bucket for menu photos. Authenticated uploads are restricted to the selected restaurant's storage folder. Existing images are not moved or deleted by this migration.

## Local checks and limits

- Existing backup artifacts were inspected locally; see `C:\Users\Admin\RestaurantOS-Backup\FINAL-BACKUP-AUDIT.txt`. It reports a readable non-empty database dump and verified project/storage hashes, but overall status `NEEDS ATTENTION` due missing service configuration and an unresolved archive TOC count discrepancy.
- The PostgreSQL client binaries exist, but `initdb` could not start because the local installation lacks `share/postgres.bki`; no local database execution was possible.
- No staging database URL/access token was configured. The only local Supabase environment points at production and was not used.
- The current Vercel project environment scopes and values could not be independently verified from this checkout. Confirm Production points to `qaxsytzaooeygymzgidt` and Preview points to `aqnkooaumbmrvrstdvey` in Vercel before any deployment. Never paste key values into chat.
- Staging migration, isolation, and app acceptance results are summarized in `PHASE1_AUDIT_REPORT.md`; functional results beyond the explicitly supplied outputs are identified as user-reported.

## Rollback

See `PHASE1_ROLLBACK_PLAN.md`. A failed run before its final `COMMIT` is transactionally reversible. After commit, recover by restoring a pre-migration staging snapshot to a separate staging project; do not manually drop tenant columns or replay partial SQL. Production has not been changed.
