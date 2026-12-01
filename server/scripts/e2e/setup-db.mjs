// (Re)creates a LOCAL database with the project's schema + migrations + seed.
// Usage: node scripts/e2e/setup-db.mjs <serverDir> [dbName]
//   dbName defaults to heggy_hub_test (used by the e2e script); `npm run db:local` uses heggy_game_local.
// WARNING: drops the database first. Only ever points at localhost.
import pg from 'pg';
import { readFileSync } from 'fs';
import { join } from 'path';

const serverDir = process.argv[2] ?? '.';
const dbName = process.argv[3] ?? 'heggy_hub_test';
if (!/^heggy_[a-z_]+$/.test(dbName)) {
  console.error(`Refusing to (re)create "${dbName}": name must look like heggy_something.`);
  process.exit(1);
}
const ROOT = 'postgresql://postgres:postgres@localhost:5432/postgres';
const TARGET = `postgresql://postgres:postgres@localhost:5432/${dbName}`;

const root = new pg.Client({ connectionString: ROOT });
await root.connect();
await root.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE);`);
await root.query(`CREATE DATABASE ${dbName};`);
await root.end();

const db = new pg.Client({ connectionString: TARGET });
await db.connect();
await db.query(readFileSync(join(serverDir, 'src/database/schema.sql'), 'utf8'));
const migrate = readFileSync(join(serverDir, 'scripts/migrate.mjs'), 'utf8');
const migrationSql = migrate.slice(migrate.indexOf('const sql = `') + 13, migrate.indexOf('`;', migrate.indexOf('const sql = `')));
await db.query(migrationSql);
await db.query(readFileSync(join(serverDir, 'src/database/seed.sql'), 'utf8'));
const r = await db.query('select count(*)::int n from questions');
console.log(`${dbName} ready, questions: ${r.rows[0].n}`);
await db.end();
