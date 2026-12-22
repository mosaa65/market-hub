const { Client } = require('pg');
(async () => {
  const c = new Client({ connectionString: process.env.PGURL });
  await c.connect();
  const tests = [
    'SELECT x FROM (SELECT ''x'' AS x) t WHERE x ~ ''[?-?]''.replace',
  ];
  try { await c.query(`SELECT '???a' ~ $1`, ['\\?{3,}']); console.log('OK1'); } catch(e){ console.log('F1', e.message); }
  try { await c.query("SELECT 'قطمة' ~ '[]'".replace('[]', '[ا-ي]')); console.log('OK2'); } catch(e){ console.log('F2', e.message); }
  await c.end();
})();
