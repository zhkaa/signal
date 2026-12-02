/**
 * Подключение к PostgreSQL.
 * Используем чистый SQL через `pg` — без ORM, все запросы видны в сервисах.
 */
import pg from 'pg';
import { config } from '#src/config.js';

// BIGINT (просмотры канала) приходит строкой — превращаем в число.
// Значения YouTube не превышают Number.MAX_SAFE_INTEGER.
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number(value));

/**
 * Облачные базы (Neon, хостинг) требуют SSL: в строке подключения есть sslmode=require.
 * Параметр убираем из строки и включаем SSL явно, с проверкой сертификата —
 * так драйвер не выдаёт предупреждений и соединение защищено от подмены.
 */
const url = new URL(config.databaseUrl);
const needsSsl = ['require', 'verify-ca', 'verify-full'].includes(url.searchParams.get('sslmode'));
url.searchParams.delete('sslmode');

export const pool = new pg.Pool({
  connectionString: url.toString(),
  max: 10,
  idleTimeoutMillis: 300_000, // держим соединения 5 минут: новое TLS-соединение к облачной БД — это сотни мс
  ...(needsSsl ? { ssl: true } : {}),
});

pool.on('error', (error) => console.error('[db] ошибка соединения:', error.message));

/** Выполнить запрос и вернуть все строки. */
export async function query(text, params = []) {
  const { rows } = await pool.query(text, params);
  return rows;
}

/** Выполнить запрос и вернуть первую строку (или null). */
export async function one(text, params = []) {
  const rows = await query(text, params);
  return rows[0] ?? null;
}

/**
 * Выполнить несколько запросов в одной транзакции.
 * @example await transaction(async (db) => { await db.query(...); });
 */
export async function transaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
