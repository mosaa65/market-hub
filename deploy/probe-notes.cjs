// Try to fix the '?' rows: maybe the original chars weren't '?' but got mangled
// during transport. Read raw bytes of one notes value:
const { Client } = require('pg');
(async () => {
  const c = new Client({ connectionString: process.env.PGURL });
  await c.connect();
  const { rows } = await c.query(
    `SELECT notes, convert_to(notes, 'UTF8') AS raw FROM accounts WHERE code='5350'`
  );
  console.log('text:', rows[0].notes);
  console.log('hex :', rows[0].raw.toString('hex'));
  await c.end();
})();
