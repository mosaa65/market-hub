param(
  [string]$ProjectRef
)

$ErrorActionPreference = "Stop"
trap {
  $previousColor = [Console]::ForegroundColor
  try {
    [Console]::ForegroundColor = [ConsoleColor]::Red
    [Console]::Error.WriteLine("ERROR: $($_.Exception.Message)")
  }
  finally {
    [Console]::ForegroundColor = $previousColor
  }
  exit 1
}
$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)

$nodeBin = "C:\Program Files\nodejs"
if (Test-Path $nodeBin) { $env:Path = "$nodeBin;$env:Path" }
function Resolve-SupabaseCli {
  $cmd = Get-Command supabase -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  Write-Host "Supabase CLI not found on PATH; using npx..." -ForegroundColor Yellow
  return "npx.cmd"
}
$global:SupabaseCli = Resolve-SupabaseCli

function Invoke-Supabase {
  param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Arguments)

  $displayArguments = [System.Collections.Generic.List[string]]::new()
  for ($index = 0; $index -lt $Arguments.Count; $index++) {
    if ($Arguments[$index] -eq "--db-url" -and $index + 1 -lt $Arguments.Count) {
      $displayArguments.Add("--db-url")
      $displayArguments.Add("<redacted database URL>")
      $index++
      continue
    }
    $displayArguments.Add($Arguments[$index])
  }

  $previousPreference = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  if ($global:SupabaseCli -eq "npx.cmd") {
    $output = & npx.cmd supabase @Arguments 2>&1
  } else {
    $output = & supabase @Arguments 2>&1
  }
  $exitCode = $LASTEXITCODE
  $ErrorActionPreference = $previousPreference

  $safeOutput = @($output | ForEach-Object { [string]$_ } | Where-Object {
    $_ -notmatch 'ANON_KEY|PUBLISHABLE_KEY|SECRET_KEY|SERVICE_ROLE_KEY|JWT_SECRET|S3_PROTOCOL_ACCESS_KEY|postgres(?:ql)?://\S+'
  })
  if ($exitCode -ne 0) {
    $details = if ($safeOutput.Count -gt 0) { "`n$($safeOutput -join "`n")" } else { "" }
    throw "Supabase CLI command failed: supabase $($displayArguments -join ' ')$details"
  }
  return $safeOutput
}

function Confirm-Migration([string]$Message) {
  if ([Console]::IsInputRedirected -or [Console]::IsOutputRedirected) {
    throw "Interactive cloud migration confirmation requires a terminal. Set CLOUD_PUSH_AUTO_CONFIRM=1 only in an approved automation run."
  }

  $selected = 1
  [Console]::WriteLine($Message)
  [Console]::WriteLine("Use the arrow keys to choose Yes or No, then press Enter. Esc cancels.")
  while ($true) {
    [Console]::Write("`r  ")
    if ($selected -eq 0) {
      Write-Host "[ Yes ]" -ForegroundColor Green -NoNewline
      [Console]::Write("    No       ")
    }
    else {
      [Console]::Write("  Yes       ")
      Write-Host "[ No ]" -ForegroundColor Yellow -NoNewline
      [Console]::Write("   ")
    }

    $key = [Console]::ReadKey($true).Key
    switch ($key) {
      { $_ -in @([ConsoleKey]::LeftArrow, [ConsoleKey]::UpArrow) } { $selected = 0 }
      { $_ -in @([ConsoleKey]::RightArrow, [ConsoleKey]::DownArrow) } { $selected = 1 }
      ([ConsoleKey]::Enter) {
        [Console]::WriteLine()
        return $selected -eq 0
      }
      ([ConsoleKey]::Escape) {
        [Console]::WriteLine()
        return $false
      }
    }
  }
}

function Invoke-CloudSeedRunner([string]$ProjectRef, [string]$Mode) {
  $previousPreference = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $raw = @(& node "scripts/db/apply-cloud-seeds.mjs" $ProjectRef $Mode 2>&1)
    $exitCode = $LASTEXITCODE
  }
  finally {
    $ErrorActionPreference = $previousPreference
  }

  $safeOutput = @($raw | ForEach-Object { [string]$_ } | Where-Object {
    $_ -notmatch 'postgres(?:ql)?://\S+|PASSWORD|SECRET|SERVICE_ROLE|ANON_KEY|JWT_SECRET'
  })
  if ($exitCode -ne 0) {
    $details = if ($safeOutput.Count -gt 0) { "`n$($safeOutput -join "`n")" } else { "" }
    throw "Cloud seed step '$Mode' failed.$details"
  }
  return $safeOutput
}

Push-Location $repoRoot
try {
  $envFile = Join-Path $repoRoot ".env"
  if (Test-Path $envFile) {
    foreach ($line in Get-Content $envFile) {
      $trimmed = $line.Trim()
      if ($trimmed -match '^[A-Za-z_][A-Za-z0-9_]*\s*=') {
        $parts = $trimmed -split '=', 2
        $name = $parts[0].Trim()
        $value = $parts[1].Trim().Trim('"').Trim("'")
        [Environment]::SetEnvironmentVariable($name, $value, "Process")
      }
    }
  }

  $linkedRefPath = Join-Path $repoRoot "supabase\.temp\project-ref"

  if ($ProjectRef) {
    Write-Host "Linking this workspace to cloud project $ProjectRef..." -ForegroundColor Cyan
    Invoke-Supabase link --project-ref $ProjectRef | Out-Null
  }

  if (-not (Test-Path $linkedRefPath)) {
    throw "No cloud project is linked. Run: supabase link --project-ref <project-ref>"
  }
  $linkedRef = (Get-Content $linkedRefPath -Raw).Trim()
  if ($ProjectRef -and $linkedRef -ne $ProjectRef) {
    throw "Linked project mismatch: expected $ProjectRef, found $linkedRef."
  }

  $migrationDbUrl = $env:SUPABASE_MIGRATION_DB_URL
  if (-not $migrationDbUrl) { $migrationDbUrl = $env:SUPABASE_DB_URL }
  if (-not $migrationDbUrl) {
    throw "Set SUPABASE_MIGRATION_DB_URL in .env to this project's direct database URL. SUPABASE_DB_URL remains the application runtime connection. Values are never printed or stored by this script."
  }

  # This path never resets a cloud database. It accepts only a completely empty
  # target or a compatible prefix of this repository's active migration history.
  try {
    $databaseHost = ([uri]$migrationDbUrl).Host
  } catch {
    throw "SUPABASE_MIGRATION_DB_URL is not a valid URL."
  }
  $databaseUri = [uri]$migrationDbUrl
  $databaseUserInfo = [uri]::UnescapeDataString($databaseUri.UserInfo)
  $databaseCredentials = $databaseUserInfo -split ":", 2
  if ($databaseCredentials.Count -ne 2 -or -not $databaseCredentials[1]) {
    throw "SUPABASE_MIGRATION_DB_URL must include the target database password in its user-info section."
  }

  $directConnection = $databaseHost -eq "db.$linkedRef.supabase.co" -and $databaseCredentials[0] -eq "postgres"
  if (-not $directConnection) {
    throw "SUPABASE_MIGRATION_DB_URL host/user does not identify linked project $linkedRef. Use the direct database host and postgres user, not a connection pooler URL."
  }
  $env:SUPABASE_DB_PASSWORD = $databaseCredentials[1]

  # Accept an empty target or a complete prefix of the active migration history.
  # Archived legacy versions are not present in this list and remain rejected.
  $migrationPath = Join-Path $repoRoot "supabase/migrations"
  $migrationFiles = @(Get-ChildItem -LiteralPath $migrationPath -Filter "*.sql" -File | Sort-Object Name)
  $migrationVersions = foreach ($file in $migrationFiles) {
    if ($file.Name -notmatch '^([0-9]+)_(.+)\.sql$') {
      throw "Invalid active migration filename: $($file.Name)"
    }
    $Matches[1]
  }
  if ($migrationVersions.Count -lt 15) {
    throw "The active migration history is incomplete; refusing to inspect the cloud target."
  }
  $duplicateVersions = @($migrationVersions | Group-Object | Where-Object Count -gt 1)
  if ($duplicateVersions.Count -gt 0) {
    throw "Duplicate active migration versions found: $(($duplicateVersions.Name) -join ', ')"
  }
  $activeVersionSql = ($migrationVersions | ForEach-Object { "'" + $_.Replace("'", "''") + "'" }) -join ","

  $baselineSafetySql = @'
WITH active_versions AS (
  SELECT version, ordinality
  FROM unnest(ARRAY[__ACTIVE_VERSIONS__]::text[]) WITH ORDINALITY AS active(version, ordinality)
), ledger_rows AS (
  SELECT version, row_number() OVER (ORDER BY version) AS position
  FROM supabase_migrations.schema_migrations
), migration_state AS (
  SELECT
    count(*)::int AS migration_count,
    count(*) FILTER (WHERE NOT EXISTS (
      SELECT 1 FROM active_versions a WHERE a.version = ledger_rows.version
    ))::int AS other_count,
    count(*) FILTER (WHERE NOT EXISTS (
      SELECT 1 FROM active_versions a
       WHERE a.ordinality = ledger_rows.position AND a.version = ledger_rows.version
    ))::int AS prefix_mismatch
  FROM ledger_rows
), public_state AS (
  SELECT count(*)::int AS relation_count
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
), target_state AS (
  SELECT CASE
    WHEN migration_state.other_count > 0 THEN 'INCOMPATIBLE_HISTORY'
    WHEN migration_state.migration_count = 0 AND public_state.relation_count = 0 THEN 'EMPTY_BASELINE_TARGET'
    WHEN migration_state.migration_count >= 15 AND migration_state.prefix_mismatch = 0 THEN 'BASELINE_READY'
    WHEN migration_state.migration_count > 0 AND migration_state.prefix_mismatch = 0 THEN 'COMPATIBLE_PREFIX'
    ELSE 'UNSAFE_TARGET'
  END AS migration_target
  FROM migration_state CROSS JOIN public_state
)
SELECT 'TARGET|' || migration_target AS result FROM target_state
UNION ALL
SELECT 'PENDING|' || active.version
  FROM active_versions active
 WHERE NOT EXISTS (SELECT 1 FROM ledger_rows ledger WHERE ledger.version = active.version)
ORDER BY result;
'@
  $baselineSafetySql = $baselineSafetySql.Replace("__ACTIVE_VERSIONS__", $activeVersionSql)
  $baselineSafetySql = ($baselineSafetySql -replace '\s+', ' ').Trim()
  $previousPreference = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  $safetyOutput = & $global:SupabaseCli $(if ($global:SupabaseCli -eq 'npx.cmd') { 'supabase' }) db query --db-url $migrationDbUrl $baselineSafetySql 2>&1
  $safetyExitCode = $LASTEXITCODE
  $ErrorActionPreference = $previousPreference
  if ($safetyExitCode -ne 0) {
    $safetyDetails = @($safetyOutput | ForEach-Object { [string]$_ } | Where-Object {
      $_ -notmatch 'ANON_KEY|PUBLISHABLE_KEY|SECRET_KEY|SERVICE_ROLE_KEY|JWT_SECRET|postgres(?:ql)?://\S+'
    })
    $details = if ($safetyDetails.Count -gt 0) { "`n$($safetyDetails -join "`n")" } else { "" }
    throw "Could not safely verify the cloud schema and migration ledger. No cloud migration was run.$details"
  }
  $safetyText = $safetyOutput -join "`n"
  $targetMatch = [regex]::Match($safetyText, 'TARGET\|(EMPTY_BASELINE_TARGET|BASELINE_READY|COMPATIBLE_PREFIX|INCOMPATIBLE_HISTORY|UNSAFE_TARGET)')
  if (-not $targetMatch.Success) {
    throw "Could not identify the cloud migration target state. No cloud migration was run."
  }
  $targetState = $targetMatch.Groups[1].Value

  $seedStatusLines = @(Invoke-CloudSeedRunner $linkedRef "status")
  $seedStatusText = $seedStatusLines -join "`n"
  $seedStatusMatch = [regex]::Match($seedStatusText, 'SEED_BOOTSTRAP\|(none|in_progress|complete)')
  if (-not $seedStatusMatch.Success) {
    throw "Could not read the first-install cloud seed status. No migration was run."
  }
  $seedBootstrapStatus = $seedStatusMatch.Groups[1].Value
  $targetIsSafe = $targetState -in @("EMPTY_BASELINE_TARGET", "BASELINE_READY") -or
    ($targetState -eq "COMPATIBLE_PREFIX" -and $seedBootstrapStatus -eq "in_progress")
  if (-not $targetIsSafe) {
    throw "Refusing to push migrations into this cloud project: its schema is not empty and its migration history is not a complete, approved prefix of the active migration history."
  }
  $pendingVersions = @([regex]::Matches($safetyText, 'PENDING\|([0-9]+)') | ForEach-Object { $_.Groups[1].Value })
  $migrationFilesByVersion = @{}
  foreach ($file in $migrationFiles) {
    if ($file.Name -notmatch '^([0-9]+)_(.+)\.sql$') {
      throw "Invalid active migration filename: $($file.Name)"
    }
    $migrationFilesByVersion[$Matches[1]] = $file
  }
  $pendingFiles = @($pendingVersions | ForEach-Object {
    if (-not $migrationFilesByVersion.ContainsKey($_)) {
      throw "Cloud migration ledger returned an unknown pending version: $_"
    }
    $migrationFilesByVersion[$_]
  })

  if ($targetState -eq "EMPTY_BASELINE_TARGET" -and $seedBootstrapStatus -eq "complete") {
    throw "Cloud target is empty but its initial system seed marker is complete. Reconcile the database state before pushing."
  }
  $isInitialSeedBootstrap = $targetState -eq "EMPTY_BASELINE_TARGET" -or $seedBootstrapStatus -eq "in_progress"

  Write-Host "Target cloud project: $linkedRef" -ForegroundColor Yellow
  if ($pendingFiles.Count -eq 0 -and -not $isInitialSeedBootstrap) {
    Write-Host "Cloud database is up to date." -ForegroundColor Green
    return
  }
  if ($pendingFiles.Count -gt 0) {
    Write-Host "Pending migrations: $($pendingFiles.Count)" -ForegroundColor Cyan
    $pendingFiles | ForEach-Object { Write-Host "  $($_.Name)" }
    $confirmationMessage = "Apply these migrations to cloud project $linkedRef?"
  } else {
    Write-Host "No migrations are pending; the first-install system seed setup is incomplete." -ForegroundColor Yellow
    $confirmationMessage = "Finish the first-install system seed setup for cloud project $linkedRef?"
  }

  # In automation this is set only by the approved deployment job. Interactive
  # use gets a small Yes/No menu instead of requiring a typed project phrase.
  if ($env:CLOUD_PUSH_AUTO_CONFIRM -eq "1") {
    $confirmed = $true
  } else {
    $confirmed = Confirm-Migration $confirmationMessage
  }
  if (-not $confirmed) {
    throw "Cloud deployment cancelled. No database changes were made."
  }

  if ($isInitialSeedBootstrap -and $seedBootstrapStatus -eq "none") {
    $beginOutput = @(Invoke-CloudSeedRunner $linkedRef "begin")
    $beginOutput | ForEach-Object { Write-Host $_ -ForegroundColor Cyan }
  }
  if ($isInitialSeedBootstrap) {
    $bucketOutput = @(Invoke-CloudSeedRunner $linkedRef "bucket-bootstrap")
    $bucketOutput | ForEach-Object { Write-Host $_ -ForegroundColor Cyan }
  }

  # Use the validated direct connection URI for migration work.
  if ($pendingFiles.Count -gt 0) {
    Invoke-Supabase db push --db-url $migrationDbUrl --yes | Out-Null
    Write-Host "Applied $($pendingFiles.Count) migration(s) to cloud project $linkedRef." -ForegroundColor Green
  }
  if ($isInitialSeedBootstrap) {
    $seedOutput = @(Invoke-CloudSeedRunner $linkedRef "initial")
    $seedOutput | ForEach-Object { Write-Host $_ -ForegroundColor Green }
  }
}
finally {
  Pop-Location
}

