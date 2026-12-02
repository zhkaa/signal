/**
 * Одноразовые токены для ссылок из писем: подтверждение почты и сброс пароля.
 * Пользователь получает случайную строку, в базе лежит только её SHA-256.
 */
import { createHash, randomBytes } from 'node:crypto';
import { one, query } from '#src/db/pool.js';

const TTL_MINUTES = { verify_email: 3 * 24 * 60, reset_password: 60 };

const hash = (token) => createHash('sha256').update(token).digest('hex');

/** Выдать новый токен; прежние неиспользованные токены того же назначения гасятся. */
export async function issue(userId, purpose) {
  const token = randomBytes(32).toString('base64url');
  await query(`UPDATE auth_tokens SET used_at = now() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`, [
    userId,
    purpose,
  ]);
  await query(
    `INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at)
          VALUES ($1, $2, $3, now() + make_interval(mins => $4))`,
    [userId, purpose, hash(token), TTL_MINUTES[purpose]],
  );
  return token;
}

/**
 * Погасить токен (атомарно, один раз) и вернуть id пользователя.
 * @returns {Promise<string|null>} null — токен неверный, просрочен или уже использован
 */
export async function consume(token, purpose) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
  const row = await one(
    `UPDATE auth_tokens SET used_at = now()
      WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()
      RETURNING user_id`,
    [hash(token), purpose],
  );
  return row?.user_id ?? null;
}

/** Проверить токен, не гася его (чтобы показать форму нового пароля). */
export async function peek(token, purpose) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return false;
  return Boolean(
    await one(
      `SELECT 1 FROM auth_tokens WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()`,
      [hash(token), purpose],
    ),
  );
}
