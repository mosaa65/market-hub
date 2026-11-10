-- Local Docker production defaults for the bundled Inama Soft instance.
-- Existing operator-edited company fields and JSON settings always win.

BEGIN;

INSERT INTO public.company_settings (
  id, name, legal_name, currency, currency_symbol, tax_rate,
  address, phone, email, invoice_prefix, purchase_invoice_prefix,
  invoice_number_period, invoice_number_digits, name_ar, name_en,
  contact_numbers, footer_contact, footer_text, barcode_enabled,
  catalog_modules, batch_settings
)
VALUES (
  1, 'Inama Soft', 'إنما سوفت', 'YER', 'ر.ي', 0,
  'إب - مفرق جبلة', '772217218', '', 'INV-', 'PO-',
  'year_month', 4, 'إنما سوفت', 'Inama Soft',
  '772217218 · 784795104', '772217218 · 784795104',
  'تطوير وبرمجة إنما سوفت', true,
  '{"profile":"milling","enableUnits":true,"enableGrainGrades":true,"enablePackagingBags":true,"enableBarcode":true,"enableMakesAndModels":false,"enableOrigins":false,"enableQualityGrades":false,"enableBrands":false,"enablePosServiceFee":false,"millingMode":"simplified"}'::jsonb,
  '{"warning_days":30,"dispatch_strategy":"FEFO","auto_sync_inventory":true,"enforce_on_purchase":true,"prevent_selling_expired":true,"enforce_batch_selection_on_pos":false}'::jsonb
)
ON CONFLICT (id) DO UPDATE SET
  name = CASE WHEN btrim(public.company_settings.name) IN ('', 'My Company')
              THEN EXCLUDED.name ELSE public.company_settings.name END,
  legal_name = CASE WHEN btrim(public.company_settings.name) IN ('', 'My Company', 'Inama Soft', 'إنما سوفت')
                    THEN COALESCE(NULLIF(btrim(public.company_settings.legal_name), ''), EXCLUDED.legal_name)
                    ELSE public.company_settings.legal_name END,
  address = CASE WHEN btrim(public.company_settings.name) IN ('', 'My Company', 'Inama Soft', 'إنما سوفت')
                 THEN COALESCE(NULLIF(btrim(public.company_settings.address), ''), EXCLUDED.address)
                 ELSE public.company_settings.address END,
  phone = CASE WHEN btrim(public.company_settings.name) IN ('', 'My Company', 'Inama Soft', 'إنما سوفت')
               THEN COALESCE(NULLIF(btrim(public.company_settings.phone), ''), EXCLUDED.phone)
               ELSE public.company_settings.phone END,
  email = COALESCE(public.company_settings.email, EXCLUDED.email),
  invoice_prefix = COALESCE(NULLIF(btrim(public.company_settings.invoice_prefix), ''), EXCLUDED.invoice_prefix),
  purchase_invoice_prefix = COALESCE(NULLIF(btrim(public.company_settings.purchase_invoice_prefix), ''), EXCLUDED.purchase_invoice_prefix),
  name_ar = CASE WHEN btrim(public.company_settings.name) IN ('', 'My Company', 'Inama Soft', 'إنما سوفت')
                 THEN COALESCE(NULLIF(btrim(public.company_settings.name_ar), ''), EXCLUDED.name_ar)
                 ELSE public.company_settings.name_ar END,
  name_en = CASE WHEN btrim(public.company_settings.name) IN ('', 'My Company', 'Inama Soft', 'إنما سوفت')
                 THEN COALESCE(NULLIF(btrim(public.company_settings.name_en), ''), EXCLUDED.name_en)
                 ELSE public.company_settings.name_en END,
  contact_numbers = CASE WHEN btrim(public.company_settings.name) IN ('', 'My Company', 'Inama Soft', 'إنما سوفت')
                         THEN COALESCE(NULLIF(btrim(public.company_settings.contact_numbers), ''), EXCLUDED.contact_numbers)
                         ELSE public.company_settings.contact_numbers END,
  footer_contact = CASE WHEN btrim(public.company_settings.name) IN ('', 'My Company', 'Inama Soft', 'إنما سوفت')
                        THEN COALESCE(NULLIF(btrim(public.company_settings.footer_contact), ''), EXCLUDED.footer_contact)
                        ELSE public.company_settings.footer_contact END,
  footer_text = CASE WHEN btrim(public.company_settings.name) IN ('', 'My Company', 'Inama Soft', 'إنما سوفت')
                     THEN COALESCE(NULLIF(btrim(public.company_settings.footer_text), ''), EXCLUDED.footer_text)
                     ELSE public.company_settings.footer_text END,
  catalog_modules = EXCLUDED.catalog_modules || COALESCE(public.company_settings.catalog_modules, '{}'::jsonb),
  batch_settings = EXCLUDED.batch_settings || COALESCE(public.company_settings.batch_settings, '{}'::jsonb),
  updated_at = now();

INSERT INTO public.company_costing_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

COMMIT;
