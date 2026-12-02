/**
 * Дневные лимиты тарифа.
 * Счётчик увеличивается атомарно одним SQL-запросом, поэтому два параллельных
 * запроса не смогут «проскочить» лимит.
 */
import { one, query } from '#src/db/pool.js';
import { UpgradeError } from '#src/lib/errors.js';
import { getPlan } from '#src/plans.js';

const TODAY = "(now() AT TIME ZONE 'utc')::date";

/** Списать одну единицу лимита или бросить UpgradeError, если лимит исчерпан. */
export async function consume(user, feature) {
  const limit = getPlan(user.plan).limits[feature];
  const row = await one(
    `INSERT INTO usage_counters (user_id, day, feature, count)
          VALUES ($1, ${TODAY}, $2, 1)
     ON CONFLICT (user_id, day, feature)
       DO UPDATE SET count = usage_counters.count + 1
       WHERE usage_counters.count < $3
     RETURNING count`,
    [user.id, feature, limit],
  );
  if (!row) throw new UpgradeError('LIMIT_REACHED');
}

/** Вернуть единицу лимита — если запрос к внешнему API не удался, пользователь не теряет попытку. */
export const refund = (user, feature) =>
  query(
    `UPDATE usage_counters SET count = count - 1
      WHERE user_id = $1 AND day = ${TODAY} AND feature = $2 AND count > 0`,
    [user.id, feature],
  );

/**
 * Выполнить действие с учётом лимита.
 * @example const data = await withUsage(user, 'research', () => youtube.niches(q));
 */
export async function withUsage(user, feature, action) {
  await consume(user, feature);
  try {
    return await action();
  } catch (error) {
    await refund(user, feature);
    throw error;
  }
}

/** Сколько использовано сегодня: { research: { used, limit }, … } */
export async function summary(user) {
  const rows = await query(`SELECT feature, count FROM usage_counters WHERE user_id = $1 AND day = ${TODAY}`, [
    user.id,
  ]);
  const used = Object.fromEntries(rows.map((row) => [row.feature, row.count]));
  const { limits } = getPlan(user.plan);
  return Object.fromEntries(
    ['research', 'ai', 'coach'].map((feature) => [feature, { used: used[feature] ?? 0, limit: limits[feature] }]),
  );
}
