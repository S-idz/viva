// Initializes a clean SQLite database with the full Viva schema.
// Usage: node scripts/init-db.mjs [--reset]
import { rmSync } from 'node:fs';

const DB_PATH = process.env.DB_PATH || './data/viva.db';
if (process.argv.includes('--reset') && DB_PATH !== ':memory:') {
  for (const suffix of ['', '-wal', '-shm']) {
    try { rmSync(`${DB_PATH}${suffix}`, { force: true }); } catch {}
  }
}

const { db } = await import('../server/db.js');
await import('../server/stats.js');
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
db.close();
console.log(`Initialized database at ${DB_PATH} with tables: ${tables.join(', ')}`);
