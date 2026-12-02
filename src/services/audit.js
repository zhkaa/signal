/**
 * Журнал действий: вход, смена пароля, оплата, действия администратора.
 * Запись в журнал никогда не ломает основное действие — ошибка только логируется.
 */
import { query } from '#src/db/pool.js';
import { logger } from '#src/lib/logger.js';

/**
 * @param {object} entry
 * @param {string} entry.action    например 'auth.login' или 'admin.grant_pro'
 * @param {string} [entry.actorId] кто сделал
 * @param {string} [entry.targetType] над чем: user, payment, project…
 * @param {string} [entry.targetId]
 * @param {object} [entry.meta]    подробности (без паролей и токенов)
 * @param {string} [entry.ip]
 */
export async function record({ action, actorId = null, targetType = null, targetId = null, meta = {}, ip = null }) {
  try {
    await query(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, meta, ip)
            VALUES ($1, $2, $3, $4, $5, $6)`,
      [actorId, action, targetType, targetId == null ? null : String(targetId), JSON.stringify(meta), ip],
    );
  } catch (error) {
    logger.error('audit.failed', { action, error });
  }
}

/** Последние записи для админ-панели. */
export const latest = (limit = 50) =>
  query(
    `SELECT a.id, a.action, a.target_type, a.target_id, a.meta, a.ip::text AS ip, a.created_at,
            u.email AS actor_email
       FROM audit_log a
       LEFT JOIN users u ON u.id = a.actor_id
      ORDER BY a.id DESC
      LIMIT $1`,
    [limit],
  );
