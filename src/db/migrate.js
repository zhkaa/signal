/**
 * Применение SQL-миграций из db/migrations по порядку имён.
 * Каждая миграция выполняется в своей транзакции и записывается в schema_migrations,
 * поэтому повторный запуск безопасен. Используется скриптом npm run db:migrate и тестами.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { query, transaction } from './pool.js';

const dir = join(import.meta.dirname, '..', '..', 'db', 'migrations');

/** @returns {Promise<string[]>} имена применённых сейчас миграций */
export async function migrate() {
  await query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name       text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  const applied = new Set((await query('SELECT name FROM schema_migrations')).map((row) => row.name));
  const pending = (await readdir(dir)).filter((file) => file.endsWith('.sql') && !applied.has(file)).sort();

  for (const file of pending) {
    const sql = await readFile(join(dir, file), 'utf8');
    await transaction(async (db) => {
      await db.query(sql);
      await db.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    });
  }
  return pending;
}
