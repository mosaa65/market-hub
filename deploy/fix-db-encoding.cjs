// Fix mojibake in DB by reading values directly via psql (UTF-8 safe) and updating inside SQL.
const { execSync } = require('child_process');

function psql(sql) {
  return execSync(`docker exec supabase-db psql -U postgres -d postgres -t -A -c "${sql.replace(/"/g, '\\"')}"`,
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

const dec1256 = new TextDecoder('windows-1256');
const charToByte = new Map();
for (let b = 0; b < 256; b++) {
  const ch = dec1256.decode(Buffer.from([b]));
  if (!charToByte.has(ch)) charToByte.set(ch, b);
}
function fix(text) {
  text = text.replace(/\uFEFF/g, '');
  const bytes = [];
  for (const ch of text) {
    if (charToByte.has(ch)) bytes.push(charToByte.get(ch));
    else if (ch.codePointAt(0) < 128) bytes.push(ch.codePointAt(0));
    else return null; // unmapped -> not mojibake
  }
  try {
    const out = Buffer.from(bytes).toString('utf8');
    return out;
  } catch { return null; }
}

// mojibake detector: contains typical mojibake chars (ظ ط Ù Ø etc) and few real Arabic letters
const targets = [
  ['units', 'name_ar'],
  ['packaging_types', 'name_ar'],
];
for (const [tbl, col] of targets) {
  console.log(`=== ${tbl}.${col} ===`);
  const sel = psql(`SELECT id, ${col} FROM ${tbl} WHERE ${col} LIKE '%\\u0637\\u0637%' OR ${col} LIKE '%\\u0638\\u0637%' OR (${col} ~ '[\\u0638\\u0637\\u0644\\u0629]' AND ${col} !~ '[\\u0621-\\u064A]{4}')`).trim();
  // simpler: fetch all and filter in JS
  const all = psql(`SELECT id, ${col} FROM ${tbl} WHERE ${col} IS NOT NULL AND ${col} <> ''`).trim();
  if (!all) { console.log('none'); continue; }
  for (const line of all.split('\n')) {
    const sep = line.indexOf('|');
    if (sep < 0) continue;
    const id = line.slice(0, sep);
    const val = line.slice(sep + 1);
    // skip if looks like real Arabic (3+ consecutive Arabic letters)
    if (/[\u0621-\u064A]{3,}/.test(val)) { continue; }
    const fixed = fix(val);
    if (!fixed || fixed === val) continue;
    if (!/[\u0621-\u064A]{2,}/.test(fixed)) { console.log(`SKIP-SUSPECT ${id}: '${val}' -> '${fixed}'`); continue; }
    const esc = fixed.replace(/'/g, "''");
    psql(`UPDATE ${tbl} SET ${col} = '${esc}' WHERE id = '${id}'`);
    console.log(`FIXED ${id}: '${val}' -> '${fixed}'`);
  }
}
console.log('=== DONE ===');
