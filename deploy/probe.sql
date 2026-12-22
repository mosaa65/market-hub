-- Probe how to repair mojibake stored as real UTF-8 chars.
-- The bytes of the intended text were each encoded as CP1256-visible chars.
-- Standard fix: treat stored chars as CP1252 bytes of UTF-8 text (double-encoded),
-- OR chars are CP1256 rendering. Test both:
-- stored: ظƒظٹط³  bytes: D8 B8 C6 92 D8 B8 D9 B9 D8 B7 C2 B3
-- This equals UTF-8 bytes of "كيس" (D9 83 D9 8A D8 B3) each byte re-mapped:
--   D9->D8B9? no. Let's check: CP1256 render of D9 83 = ظ + ?; CP1252 render of D9=ظ™...
-- Actually pattern = each byte b replaced by UTF-8 encoding of CP1252 char b:
--   D9 -> ظ (D8B8)? CP1252 0xD9 = ظ™ in latin1 render... test empirically instead:
SELECT convert_from(convert_to(e'ظ\x0099ظ\x00b9ظ\x00b7آ³','UTF8'),'UTF8');
