-- Fix mojibake: text was encoded UTF-8 but decoded as Windows-1256, then stored.
-- Repair: convert back via latin1->utf8 round trip using convert(convert_to(x,'LATIN1')...)
-- Step 1: repair Windows-1256 style mojibake (ظ... patterns)
UPDATE units SET
  name = convert(convert_to(name, 'LATIN1')::bytea, 'UTF8')::text,
  short_name = convert(convert_to(short_name, 'LATIN1')::bytea, 'UTF8')::text,
  name_ar = CASE WHEN name_ar IS NOT NULL THEN convert(convert_to(name_ar, 'LATIN1')::bytea, 'UTF8')::text END
WHERE name LIKE '%ظ%';

UPDATE categories SET
  name = convert(convert_to(name, 'LATIN1')::bytea, 'UTF8')::text,
  name_ar = CASE WHEN name_ar IS NOT NULL THEN convert(convert_to(name_ar, 'LATIN1')::bytea, 'UTF8')::text END
WHERE name LIKE '%ظ%';

UPDATE accounts SET
  notes = convert(convert_to(notes, 'LATIN1')::bytea, 'UTF8')::text
WHERE notes LIKE '%ظ%' OR notes LIKE '%آ%';
