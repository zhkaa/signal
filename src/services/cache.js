/**
 * Простой кэш в PostgreSQL: ключ → JSON до времени истечения.
 * Работает одинаково при одном и нескольких экземплярах сервера.
 */
import { one, query } from '#src/db/pool.js';

export async function get(key) {
  const row = await one('SELECT data FROM cache WHERE key = $1 AND expires_at > now()', [key]);
  return row?.data ?? null;
}

export async function set(key, data, ttlMinutes) {
  await query(
    `INSERT INTO cache (key, data, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3))
     ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, expires_at = EXCLUDED.expires_at`,
    [key, JSON.stringify(data), ttlMinutes],
  );
  return data;
}

/** Взять из кэша или посчитать и сохранить. */
export async function remember(key, ttlMinutes, compute) {
  const hit = await get(key);
  return hit ?? set(key, await compute(), ttlMinutes);
}

/** Удалить просроченные записи (вызывается по таймеру из server.js). */
export const prune = () => query('DELETE FROM cache WHERE expires_at < now()');
