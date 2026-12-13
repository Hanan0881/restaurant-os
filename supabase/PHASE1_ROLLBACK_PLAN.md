# Phase 1 tenancy migration rollback and recovery

## Before running on staging

- Confirm the dashboard project reference is `aqnkooaumbmrvrstdvey`.
- Create a staging-specific database snapshot/export and save its timestamp and verification output.
- Keep the original staging project intact. Prefer testing on a disposable restored staging project.
- Never run this migration or rollback instructions against production (`qaxsytzaooeygymzgidt`).

## If the migration reports an error

The migration starts with `BEGIN` and reaches `COMMIT` only after its final checks. A statement error should leave the transaction uncommitted and PostgreSQL will roll back its transactional DDL/data updates when the connection is closed. Do not copy and run only the remaining statements. If SQL Editor keeps the transaction open/aborted, issue `ROLLBACK;` in that same editor session, then save the exact error and stop for review.

After rollback, verify that `public.restaurants` and `public.platform_workspace_sessions` were not left behind by the attempted run and rerun the precheck counts. If any tenancy changes remain, do not retry; preserve the staging project and its logs for investigation.

## If the migration committed but staging acceptance fails

There is no safe automatic down-migration. The migration adds ownership columns, changes `restaurant_settings.id` to integer/identity form, scopes QR RPCs, changes policies and functions, and adds tenant-aware order counters. Dropping those changes by hand could lose data written after migration.

1. Stop test writes and keep the migrated staging project for diagnosis.
2. Restore the pre-migration **staging-specific** snapshot to a *new* disposable staging project, or use Supabase point-in-time recovery into a separate project if enabled.
3. Reapply the previous staging app configuration to that new project and verify its pre-migration counts.
4. Never restore production data over production as a rollback step. Do not delete the migrated staging project until the recovery copy has been checked.

## Production recovery boundary

Production has not been contacted or modified by this work. A production rollout is a separate future approval and must have its own fresh verified backup, maintenance plan, exact Super Admin confirmation, staging acceptance results, and recovery window. Do not use this staging migration file as a production rollback script.
