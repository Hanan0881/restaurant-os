# Local baseline bootstrap

This procedure prepares a **separate disposable local Supabase project**. It leaves the repository's Supabase configuration, migration files and `.temp` untouched. No remote project is needed. Do not use `db reset`, `db push`, `link`, or a remote database URL for this procedure.

## What the backup contains

The supplied public-schema dump contains `orders`, `restaurant_tables`, `staff_members`, `table_sessions` and the earlier QR/order functions. It has no `restaurants`, `platform_workspace_sessions`, tenant columns, or `current_restaurant_id()`. It is consistent with the **pre-tenancy** schema, including changes through the December 7 inventory-restoration migration. The first candidate replay is `20261207120000_multi_restaurant_tenancy.sql`, followed by later files in filename order. A schema-only dump does not establish which migration versions were actually applied. Confirm this cutoff against the original migration records if available. In particular, the dump has the inventory restoration marker and updated order/session functions, but no archive, supplier or guest-design tables.

The custom-format dump is not restored. Only the supplied public schema is imported into a newly created local project. Its foreign keys and function bodies reference `auth` and other Supabase-provided objects, so plain PostgreSQL is insufficient. The dump was produced by pg_dump 19 and includes psql `\restrict` directives. An older local psql may reject these. Stop if that happens and use a compatible client in the disposable environment; do not strip directives blindly.

## 1. Prepare the plan

In PowerShell, from the repository root:

```powershell
$repo = (Get-Location).Path
$cli = Join-Path $repo 'node_modules\.bin\supabase.cmd'
docker --version
docker info
& $cli --version
$planDir = Join-Path $env:TEMP ('restaurant-os-plan-' + [guid]::NewGuid().ToString('N'))
& .\scripts\prepare-local-baseline.ps1 -OutputDirectory $planDir
Get-Content (Join-Path $planDir 'plan.json')
```

The helper only reads the dump and migrations, then writes a hash manifest into a new temporary folder. If the CLI reports a filesystem error, stop and resolve the local installation issue in your own terminal. No database command has run at this stage.

## 2. Create a separate local project

Check Docker is running and the default Supabase ports are free. If another local project uses them, stop and choose separate ports in the **new temporary project's** config before starting. Do not change the repository config.

```powershell
$scratch = Join-Path $env:TEMP ('restaurant-os-local-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $scratch | Out-Null
Push-Location $scratch
& $cli init
if ($LASTEXITCODE -ne 0) { throw 'Local init failed' }
Get-Content .\supabase\config.toml | Select-String 'project_id|major_version|port ='
```

Use the generated unique project ID. Ensure the database major version is 17, matching the repository configuration and dump source. The following starts local containers and may download images. It does not link a remote project.

```powershell
& $cli start
if ($LASTEXITCODE -ne 0) { throw 'Local start failed' }
docker ps --format '{{.Names}}'
```

Find the database container belonging to this new project. Set `$dbContainer` to its exact name, typically `supabase_db_<project_id>`. Verify the name before continuing. If the expected container is absent, stop.

```powershell
$dbContainer = 'supabase_db_REPLACE_WITH_NEW_PROJECT_ID'
docker inspect --format '{{.Name}}' $dbContainer
```

## 3. Import the public baseline into the disposable container

These commands target the named local Docker container only. Do not substitute an external connection string. The destination must be the new empty project from step 2.

```powershell
$baseline = 'C:\Users\Admin\RestaurantOS-Backup\Database-Backup-Phase-3\restaurant-os-public-schema.sql'
docker cp $baseline "${dbContainer}:/tmp/restaurant-public-baseline.sql"
if ($LASTEXITCODE -ne 0) { throw 'Copy failed' }
docker exec $dbContainer psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 --single-transaction -f /tmp/restaurant-public-baseline.sql
if ($LASTEXITCODE -ne 0) { throw 'Baseline import failed; stop and inspect the error' }
```

## 4. Review and replay later migrations

The tenancy migration requires an existing first administrator matching its configured bootstrap identity in both `auth.users` and `staff_members`. The schema-only backup contains no accounts or business data. **A fresh import alone cannot satisfy this prerequisite.** Do not substitute production credentials or fabricate migration history. Arrange an approved synthetic local bootstrap fixture matching the migration's requirements before proceeding. If that cannot be done, stop here. Later migrations may also depend on data or platform components absent from the dump.

After the local bootstrap is satisfied, review `plan.json` and each candidate migration. The following replays the files directly into the disposable database, stopping on the first error. It does not mark versions as applied in Supabase migration history. It is not a substitute for `supabase db reset`.

```powershell
$plan = Get-Content (Join-Path $planDir 'plan.json') -Raw | ConvertFrom-Json
foreach ($entry in $plan.migrations) {
  $file = Join-Path (Join-Path $repo 'supabase\migrations') $entry.file
  if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $entry.sha256) { throw 'Migration changed since planning' }
  docker cp $file "${dbContainer}:/tmp/restaurant-replay.sql"
  if ($LASTEXITCODE -ne 0) { throw "Copy failed: $($entry.file)" }
  docker exec $dbContainer psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -f /tmp/restaurant-replay.sql
  if ($LASTEXITCODE -ne 0) { throw "Replay failed: $($entry.file); stop and inspect" }
}
Pop-Location
```

Some migrations contain their own transactions or data-dependent changes. Do not rerun a failed file blindly. Retain the disposable environment for inspection and start a different fresh project if necessary. The waiter migration is included as-is and requires its own review before replay. No SQL has been executed as part of preparing this guide. Baseline compatibility and the complete replay remain unverified.

## 5. Stop without deleting data

```powershell
Push-Location $scratch
& $cli stop
Pop-Location
```

This guide does not remove volumes, existing projects, backups or user data. Keep the temporary plan and project until you have reviewed the results.
