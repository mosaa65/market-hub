# Scan all text columns in all public tables for mojibake / ??? corruption
$queries = @()
$tables = docker exec supabase-db psql -U postgres -d postgres -Atc "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE';"
foreach ($t in $tables) {
  $cols = docker exec supabase-db psql -U postgres -d postgres -Atc "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='$t' AND data_type IN ('text','character varying');"
  foreach ($c in $cols) {
    $queries += "SELECT '$t' AS tbl, '$c' AS col, count(*) AS cnt FROM public.`"$t`" WHERE `"$c`" IS NOT NULL AND (`"$c`" LIKE '%?%' OR `"$c`" LIKE '%ظ%' OR `"$c`" LIKE '%Ø%' OR `"$c`" LIKE '%Ã%') HAVING count(*) > 0;"
  }
}
$batch = $queries -join "`n"
$batch | Out-File -Encoding utf8 deploy\scan-corrupted.sql
docker cp deploy\scan-corrupted.sql supabase-db:/tmp/scan.sql
docker exec supabase-db psql -U postgres -d postgres -f /tmp/scan.sql
