// Fix double-encoded Arabic mojibake in DB rows.
// Stored pattern: each byte of the original UTF-8 text was interpreted as a
// Windows-1252 char and re-encoded to UTF-8. Repair = utf8-decode stored text,
// map each char back to its CP1252 byte, then interpret bytes as UTF-8.
const { Client } = require('pg');

function fix(s) {
  try {
    const bytes = Buffer.from(s, 'latin1'); // map char code -> byte
    const out = bytes.toString('utf8');
    // sanity: result should contain Arabic or ASCII letters
    return /[\u0600-\u06FF]/.test(out) ? out : null;
  } catch { return null; }
}

(async () => {
  const c = new Client({ connectionString: process.env.PGURL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
  await c.connect();
  const jobs = [
    ['units', ['name', 'short_name', 'name_ar']],
    ['categories', ['name', 'name_ar']],
    ['accounts', ['notes']],
  ];
  for (const [table, cols] of jobs) {
    for (const col of cols) {
      const { rows } = await c.query(
        `SELECT id, "${col}" AS v FROM ${table} WHERE "${col}" ~ '[ظŒطکظ‰آ«ظژ]|\\?\\?'`
      );
      for (const r of rows) {
        const f = fix(r.v);
        if (f) {
          await c.query(`UPDATE ${table} SET "${col}"=$1 WHERE id=$2`, [f, r.id]);
          console.log(`${table}.${col} ${r.id}: ${r.v} -> ${f}`);
        } else {
          console.log(`SKIP ${table}.${col} ${r.id}: ${r.v}`);
        }
      }
    }
  }
  await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
