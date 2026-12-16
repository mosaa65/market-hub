# مرة واحدة (2026-11-09): أزال تعريفات الدوال التي نقلت إلى الباك اند في
# المراحل 1..13 من ملفات الأساس 002..013، بدل تعريفها ثم إسقاطها بـ DROP
# لاحقًا. طُبّق مرة واحدة؛ لا يلزم تشغيله مجددًا بعد أن أُدخلت ملفاته ضمنًا.
#
# يعتمد على قائمة الأسماء التي كان مصدرها الأصلي ترحيلات الإسقاط المذكورة
# في scripts/_dead_fns.txt، وهو غير موجود الآن (حُذف بعد التطبيق). لأي
# إعادة استخدام مستقبلية أنشئ الملف أولًا بأسماء الدوال المطلوب حذف تعريفاتها.
#
# قسم pg_dump يبدأ بـ "-- Name: ..." وينتهي عند "-- Name:" التالي. يُحذف
# القسم إذا كان من نوع FUNCTION واسمه في القائمة. لا يُعدَّل أي شيء آخر.
#
# الاستخدام:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/archive/legacy-utilities/strip-dead-functions.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/archive/legacy-utilities/strip-dead-functions.ps1 -Apply

param([switch]$Apply)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$mig = Join-Path $root 'supabase/migrations'
$deadFile = Join-Path $PSScriptRoot '_dead_fns.txt'

$protected = @(
  'has_role','is_staff','is_platform_admin','is_platform_superadmin',
  'business_now','business_today','business_timestamp','business_timezone',
  'item_stock_effect','item_effective_policy','item_has_stock_history','item_line_type',
  'product_quantity_in_base','product_uom_price','product_uom_factor','resolve_unit_cost',
  'approve_item_policy_change','save_product_uom_settings','fn_next_document_number',
  'fn_format_document_number','fn_resolve_document_numbering','fn_document_numbering_sequence_name',
  'next_invoice_number','next_stock_opening_number','next_stock_adjustment_number',
  'next_journal_number','next_supplier_voucher_number','derive_payment_status',
  'customer_credit_limit_allows','customer_balance_lock','recalculate_customer_balance',
  'post_stock_delta','apply_cost_movement','create_journal_entry','reverse_journal_entry',
  'set_period_status','assert_period_open','post_sales_invoice','post_sales_invoice_cogs',
  'balance_and_post_return','post_journal_entry','resolve_document_settlement_account',
  'resolve_writable_payment_method','payment_method_ledger_account','expense_can','expense_role_rank',
  'expense_actor','expense_assert_capability','expense_round','expense_settlement_status',
  'expense_line_net','expense_line_production_base_amount','expense_required_approval_rank',
  'expense_log_action','expense_posting_account_code','expense_write_supplier_ledger',
  'expense_reverse_supplier_ledger','can_read_finance','can_read_expense_entry',
  'can_author_payment_methods','can_operate_milling','can_view_milling','is_system_customer',
  'platform_admin_audit_self','customer_balance_reconciliation_report','sync_apply_operation',
  'audit_item_policy_snapshot','handle_new_user','normalize_auth_user_token_columns',
  'tg_set_updated_at','sync_item_class_from_policy','sync_product_base_uom','tg_customers_system_guard'
)

$dead = @(Get-Content $deadFile -Encoding UTF8 | Where-Object { $_.Trim() -ne '' } | ForEach-Object { $_.Trim() } | Where-Object { $protected -notcontains $_ })

$targets = @(
  '002_identity_settings_platform_audit.sql','003_catalog_reference.sql',
  '004_partners_and_ledgers.sql','005_products_and_inventory.sql',
  '006_stock_movements_and_costing.sql','007_sales_and_collections.sql',
  '008_purchasing_and_returns.sql','009_accounting_ledger.sql','010_expenses.sql',
  '011_treasury_and_payment_methods.sql','012_milling_and_custody.sql',
  '013_production.sql'
)

foreach ($f in $targets) {
  $path = Join-Path $mig $f
  $text = [System.IO.File]::ReadAllText($path)
  $lines = $text -split "`n", 0
  $out = New-Object System.Collections.Generic.List[string]
  $i = 0
  $removed = New-Object System.Collections.Generic.List[string]
  $skip = $false
  foreach ($line in $lines) {
    if ($line -match '^-- Name: ') {
      $skip = $false
      if ($line -match '^-- Name: (?:FUNCTION )?([a-z_][a-z0-9_]*)' ) {
        $n = $Matches[1]
        $isFunctionSection = $line -match 'Type: FUNCTION' -or $line -match '^-- Name: FUNCTION '
        if ($isFunctionSection -and ($dead -contains $n)) {
          $skip = $true
          $removed.Add($n) | Out-Null
        }
      }
    }
    if (-not $skip) { $out.Add($line) | Out-Null }
  }
  if ($removed.Count -gt 0) {
    Write-Output ("{0}: removes {1} definitions -> {2}" -f $f, $removed.Count, (($removed | Sort-Object -Unique) -join ', '))
    if ($Apply) {
      [System.IO.File]::WriteAllText($path, ($out -join "`n"), (New-Object System.Text.UTF8Encoding($false)))
    }
  } else {
    Write-Output ("{0}: nothing to remove" -f $f)
  }
}
