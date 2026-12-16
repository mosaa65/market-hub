# Makes every `CREATE SEQUENCE public.x` in the baseline migrations idempotent
# (`CREATE SEQUENCE IF NOT EXISTS`).
#
# Why: on a hosted Supabase project a failed `supabase db reset` truncates tables
# but does NOT drop sequences, so the next reset aborts with
#   ERROR: relation "customer_payment_seq" already exists (SQLSTATE 42P07)
# before reaching the rest of the schema. Making the statement idempotent keeps
# the baseline re-runnable on any leftover state.
#
# Idempotent itself: running it twice changes nothing.

param([switch]$Apply)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$mig = Join-Path $root 'supabase/migrations'

foreach ($file in Get-ChildItem -LiteralPath $mig -Filter '*.sql' | Sort-Object Name) {
  $text = [System.IO.File]::ReadAllText($file.FullName)
  $matches = [regex]::Matches($text, '(?m)^CREATE SEQUENCE (?!IF NOT EXISTS)public\.[a-z0-9_]+')
  if ($matches.Count -eq 0) { continue }

  $updated = [regex]::Replace($text, '(?m)^CREATE SEQUENCE (?!IF NOT EXISTS)(public\.[a-z0-9_]+)', 'CREATE SEQUENCE IF NOT EXISTS $1')
  Write-Output ("{0}: {1} sequence(s) made idempotent" -f $file.Name, $matches.Count)
  if ($Apply) {
    [System.IO.File]::WriteAllText($file.FullName, $updated, (New-Object System.Text.UTF8Encoding($false)))
  }
}
