/**
 * Обращения в поддержку с формы «Контакты» на лендинге.
 */
import { query } from '#src/db/pool.js';

export const TOPICS = {
  question: 'Вопрос о сервисе',
  billing: 'Оплата и подписка',
  bug: 'Ошибка на сайте',
  partnership: 'Сотрудничество',
  legal: 'Персональные данные и документы',
};

export const create = ({ userId = null, name, email, topic, message, ip = null }) =>
  query(`INSERT INTO support_messages (user_id, name, email, topic, message, ip) VALUES ($1, $2, $3, $4, $5, $6)`, [
    userId,
    name,
    email,
    topic,
    message,
    ip,
  ]);

export const list = (status = null) =>
  query(
    `SELECT id, name, email, topic, message, status, created_at
       FROM support_messages
      WHERE $1::text IS NULL OR status = $1
      ORDER BY created_at DESC
      LIMIT 100`,
    [status],
  );

export const setStatus = (id, status) => query('UPDATE support_messages SET status = $1 WHERE id = $2', [status, id]);

export const countNew = async () =>
  (await query(`SELECT count(*)::int AS count FROM support_messages WHERE status = 'new'`))[0].count;
