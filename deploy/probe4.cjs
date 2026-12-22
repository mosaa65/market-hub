const { Client } = require('pg');
const CP1256 = require('./cp1256-table.cjs');
const charToByte = new Map();
CP1256.forEach((cp, b) => { if (cp !== 0 && !charToByte.has(cp)) charToByte.set(cp, b); });
(async () => {
  const c = new Client({ connectionString: process.env.PGURL });
  await c.connect();
  const r = (await c.query(`SELECT name_ar FROM hr_document_types LIMIT 1`)).rows[0].name_ar;
  for (const ch of r) {
    const cp = ch.codePointAt(0);
    const b = charToByte.get(cp);
    console.log(ch, 'U+' + cp.toString(16).toUpperCase(), '->', b === undefined ? 'MISSING' : '0x' + b.toString(16));
  }
  await c.end();
})();
