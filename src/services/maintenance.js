/**
 * Плановая уборка базы: раз в час удаляет то, что больше не нужно.
 * Сроки хранения — здесь, в одном месте (их же описывает политика конфиденциальности).
 */
import { query } from '#src/db/pool.js';
import { logger } from '#src/lib/logger.js';

const TASKS = [
  ['кэш', `DELETE FROM cache WHERE expires_at < now()`],
  ['токены', `DELETE FROM auth_tokens WHERE expires_at < now() - interval '7 days'`],
  ['счётчики лимитов', `DELETE FROM usage_counters WHERE day < current_date - 90`],
  ['журнал', `DELETE FROM audit_log WHERE created_at < now() - interval '1 year'`],
  ['вебхуки', `DELETE FROM webhook_events WHERE received_at < now() - interval '90 days'`],
  [
    'закрытые обращения',
    `DELETE FROM support_messages WHERE status = 'closed' AND created_at < now() - interval '1 year'`,
  ],
];

export async function cleanup() {
  for (const [name, sql] of TASKS) {
    try {
      await query(sql);
    } catch (error) {
      logger.error('maintenance.failed', { task: name, error });
    }
  }
}
