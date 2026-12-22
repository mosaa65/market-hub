const { Client } = require('pg');
const CP1256 = require('./cp1256-table.cjs');
const charToByte = new Map();
CP1256.forEach((cp, b) => { if (cp !== 0 && !charToByte.has(cp)) charToByte.set(cp, b); });
function fix(s) {
  const bytes = [];
  for (const ch of s) {
    const b = charToByte.get(ch.codePointAt(0));
    if (b === undefined) return null;
    bytes.push(b);
  }
  return Buffer.from(bytes).toString('utf8');
}
(async () => {
  const c = new Client({ connectionString: process.env.PGURL });
  await c.connect();
  const r = (await c.query(`SELECT name_ar FROM hr_document_types LIMIT 1`)).rows[0].name_ar;
  console.log('orig:', r);
  console.log('fixed:', fix(r));
  await c.end();
})();
