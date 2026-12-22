const { Client } = require('pg');
(async () => {
  const c = new Client({ connectionString: process.env.PGURL });
  await c.connect();
  try { await c.query(`SELECT '???a' ~ $1`, ['\\?{3,}']); console.log('OK1'); } catch (e) { console.log('F1', e.message); }
  try { await c.query(`SELECT 'قطمة' ~ $1`, ['[ا-ي]']); console.log('OK2'); } catch (e) { console.log('F2', e.message); }
  try { await c.query(`SELECT 'a' ~ $1`, ['[ا-يآ-ي]']); console.log('OK3'); } catch (e) { console.log('F3', e.message); }
  try { await c.query(`SELECT 'a' ~ $1`, ['\\?{3,}|[ا-ي]']); console.log('OK4'); } catch (e) { console.log('F4', e.message); }
  await c.end();
})();
