# Order archive rollout

This feature uses only the new `20261210100000_order_archives.sql` migration and the private `order-archives` Storage bucket. It does not create a Supabase database backup and does not change any Supabase project credentials.

## Production rollout

This rollout can target the existing production project directly; a separate test project is optional. The migration only adds archive tables, indexes, a private Storage bucket, and service-role RPCs, and updates existing trigger-function behavior only for the guarded archive/restore operations. Applying the migration does not archive or delete any existing orders.

### Apply the migration to production

Migration file: `supabase/migrations/20261210100000_order_archives.sql`.

From PowerShell at `C:\Users\Admin\restaurant-os`, use the **production project's** Session Pooler URI copied from Supabase **Connect**. For the current production project, the URI format is:

```powershell
$env:PGCONN = 'postgresql://postgres.qaxsytzaooeygymzgidt:[DATABASE-PASSWORD]@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres'
& "C:\Program Files\PostgreSQL\19\bin\psql.exe" "$env:PGCONN" --single-transaction -v ON_ERROR_STOP=1 -f ".\supabase\migrations\20261210100000_order_archives.sql"
```

Replace the password placeholder with the production database password. URL-encode reserved characters in the password. Confirm the pooler host in the production project's Connect panel. `--single-transaction` and `ON_ERROR_STOP` ensure a failed statement rolls back the migration instead of leaving a partial schema. This command applies only the named archive migration; do not use `supabase db push` here because the existing database may have migration history that differs from the checked-in files.

The migration is applied only when the command exits successfully. Confirm that the five archive functions and four archive tables exist before deploying the app.

### Deploy the application

Commit and push the archive-related application files to a branch, open a PR against `main`, review the changed files, and merge it to trigger the existing Vercel Production deployment. Do not include unrelated dirty files in the commit. The production cron route is configured for 03:15 UTC daily and requires `CRON_SECRET`.

### First production archive run

1. Sign in as the restaurant owner or Super Admin and open **Archived Orders**. Build the production dry-run report. It lists exact records older than the rolling 60-day cutoff with status `Completed` or `Cancelled`, using `orders.created_at` grouped by the `Asia/Karachi` business month.
2. Review every dry-run page. The report shows total candidates and individual order dates/statuses; the Super Admin view can filter by restaurant. Do not enable archive execution until those counts and ranges are reviewed.
3. Only after that review and your explicit approval, set these Vercel environment variables for Production:
   - `ORDER_ARCHIVE_ENABLED=true`
   - `ORDER_ARCHIVE_FIRST_RUN_APPROVAL=approved`
   - `CRON_SECRET` to a new random secret used by Vercel Cron
4. The manual Run button handles one batch of up to 250 eligible orders. The daily cron handles one bounded batch per restaurant, prioritizing restaurants with the oldest or no recent run. The endpoint requires `Authorization: Bearer $CRON_SECRET`, and without the two archive approval variables its default behavior is a no-op.

Do not set the approval variables before you have reviewed the production dry-run and explicitly approved the first production archive run. Every batch creates and verifies a ZIP, reads the uploaded object back from private Storage, checks its checksum, manifest, tenant IDs, relationships, and record counts, writes exact database snapshots, and only then removes source order rows in a transaction.

## Archive contents and restore

Each private ZIP contains `orders.json`, `order_items.json`, `payments.json`, `related_records.json`, and `manifest.json`. Payment method/status and totals are fields on `orders`; there is no separate payments table in the checked-in migrations. The full original rows are also retained in the restricted archive index to support server-side search and exact restoration. Existing inventory transaction rows, customers, tables, table sessions, and order-number counters are retained.

Restore is owner/Super Admin authenticated and tenant-checked. It inserts the original order and item IDs, prices, references, and payment fields. A service-role-only transaction marker suppresses the original order-number generation, table occupancy, staff activity, item-price gate, and inventory deduction triggers for that restoration; tenant and foreign-key validation still run. It records the actor and restore time and updates customer lifetime totals from both active and archived orders.

## Test notes

The archive ZIP utility supports standard deflated ZIP archives up to the standard 32-bit ZIP size limit (ZIP64 is not supported). The daily worker handles one bounded batch per restaurant per invocation, prioritizing restaurants with the oldest or no recent run so a tenant with a large backlog does not continually block other tenants. Each immutable batch ZIP is placed under the same restaurant/year/month folder, so a large month is split into multiple ZIP parts without rewriting prior verified archives.
