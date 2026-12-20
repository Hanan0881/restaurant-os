param(
  [string]$Baseline = 'C:\Users\Admin\RestaurantOS-Backup\Database-Backup-Phase-3\restaurant-os-public-schema.sql',
  [string]$OutputDirectory = (Join-Path $env:TEMP ('restaurant-os-baseline-' + [guid]::NewGuid().ToString('N')))
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$source = (Resolve-Path -LiteralPath $Baseline).Path
$destination = [IO.Path]::GetFullPath($OutputDirectory)
$tempRoot = [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\') + '\'
if (-not $destination.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase)) {
  throw 'Output must be a new directory under the Windows temporary directory.'
}
if (Test-Path -LiteralPath $destination) { throw 'Output directory already exists.' }

$sql = Get-Content -Raw -LiteralPath $source
if ($sql -notmatch 'CREATE TABLE public\.orders\s*\(' -or
    $sql -notmatch 'CREATE TABLE public\.staff_members\s*\(' -or
    $sql -match 'CREATE TABLE public\.restaurants\s*\(' -or
    $sql -match 'CREATE TABLE public\.platform_workspace_sessions\s*\(') {
  throw 'Baseline differs from the inspected pre-tenancy snapshot. Review the cutoff manually.'
}
if ($sql -match '(?im)^COPY\s+|^INSERT\s+INTO\s+') {
  throw 'Possible data statements detected. Review the baseline before preparing a plan.'
}

$migrationDir = Join-Path $repo 'supabase\migrations'
$all = @(Get-ChildItem -LiteralPath $migrationDir -Filter '*.sql' | Sort-Object Name)
$cutoff = '20261207120000'
if (-not ($all | Where-Object { $_.Name.StartsWith($cutoff) })) { throw 'Expected tenancy migration not found.' }
$later = @($all | Where-Object { $_.Name.Substring(0,14) -ge $cutoff })
New-Item -ItemType Directory -Path $destination | Out-Null
$manifest = [ordered]@{
  status = 'candidate-only; review and bootstrap required'
  baseline = $source
  baselineSha256 = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
  candidateFirstMigration = $cutoff
  migrations = @($later | ForEach-Object { [ordered]@{ file = $_.Name; sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash } })
}
$manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $destination 'plan.json') -Encoding utf8
Write-Output "Plan only: $destination"
Write-Output 'No database commands were run. Review plan.json and README-local-baseline.md.'
