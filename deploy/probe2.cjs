const { Client } = require('pg');
(async () => {
  const c = new Client({ connectionString: process.env.PGURL });
  await c.connect();
  const r = (await c.query(`SELECT name_ar FROM hr_document_types LIMIT 1`)).rows[0].name_ar;
  console.log('value:', JSON.stringify(r));
  console.log('has ط§ظ„:', /ط§ظ„/.test(r));
  console.log('has ظط combo:', /[ظط][طظ]/.test(r));
  await c.end();
})();
