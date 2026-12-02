/**
 * Применяет новые SQL-миграции из db/migrations.
 * Запуск: npm run db:migrate
 */
import { migrate } from '#src/db/migrate.js';
import { pool } from '#src/db/pool.js';

const applied = await migrate();
for (const file of applied) console.log(`✔ ${file}`);
console.log(applied.length ? `Готово: применено ${applied.length}` : 'База уже актуальна');
await pool.end();
