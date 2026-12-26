// Applies the files in db/updates that this database does not have yet, in order.
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { config } = require('../src/db');

async function applyUpdates() {
  const conn = await mysql.createConnection({ ...config, multipleStatements: true });
  try {
    await conn.query('CREATE TABLE IF NOT EXISTS schema_updates (name VARCHAR(100) PRIMARY KEY) ENGINE=InnoDB');
    const done = new Set((await conn.query('SELECT name FROM schema_updates'))[0].map((r) => r.name));
    const dir = path.join(__dirname, 'updates');
    const fresh = fs.readdirSync(dir).filter((f) => f.endsWith('.sql') && !done.has(f)).sort();
    for (const name of fresh) {
      await conn.query(fs.readFileSync(path.join(dir, name), 'utf8'));
      await conn.query('INSERT INTO schema_updates (name) VALUES (?)', [name]);
    }
    return fresh;
  } finally { await conn.end(); }
}

module.exports = applyUpdates;

if (require.main === module) {
  applyUpdates()
    .then((names) => console.log(names.length ? `Applied: ${names.join(', ')}` : 'The database is up to date.'))
    .catch((err) => { console.error(err.message); process.exitCode = 1; })
    .finally(() => require('../src/db').pool.end());
}
