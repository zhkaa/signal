/**
 * Пользователи: регистрация, вход, профиль, пароль, удаление и выгрузка данных.
 * Текущий тариф вычисляется прямо в запросе из таблицы subscriptions.
 */
import { one, query, transaction } from '#src/db/pool.js';
import { AppError } from '#src/lib/errors.js';
import { hashPassword, verifyPassword } from '#src/lib/password.js';

/** Поля пользователя + вычисленный тариф. Pro активен, пока не истёк оплаченный период. */
const USER_SELECT = `
  SELECT u.id, u.email, u.name, u.role, u.is_blocked, u.channel_id, u.created_at,
         u.email_verified_at, u.last_login_at,
         (u.password_hash IS NOT NULL) AS has_password,
         (u.google_id IS NOT NULL) AS has_google,
         CASE WHEN u.role = 'admin' OR s.current_period_end > now() THEN 'pro' ELSE 'free' END AS plan,
         s.status AS subscription_status,
         s.current_period_end
    FROM users u
    LEFT JOIN subscriptions s ON s.user_id = u.id
`;

// Хэш-заглушка: проверяем «пароль» даже для несуществующей почты,
// чтобы по времени ответа нельзя было узнать, есть ли такой аккаунт.
const DUMMY_HASH = 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$' + 'A'.repeat(86) + '==';

export const findById = (id) => one(`${USER_SELECT} WHERE u.id = $1`, [id]);

/**
 * Пользователь для каждого запроса кабинета — одним запросом к базе вместе с данными
 * боковой панели (число проектов, активное объявление). Каждый лишний запрос к облачной
 * базе — это задержка, поэтому здесь всё собрано вместе.
 */
export const findForRequest = (id) =>
  one(
    `SELECT q.*,
            (SELECT count(*)::int FROM projects p WHERE p.user_id = q.id) AS project_count,
            (SELECT a.text FROM announcements a WHERE a.is_active ORDER BY a.created_at DESC LIMIT 1) AS announcement
       FROM (${USER_SELECT} WHERE u.id = $1) q`,
    [id],
  );

export const findByEmail = (email) => one('SELECT id, name, email, is_blocked FROM users WHERE email = $1', [email]);

export async function register({ name, email, password }) {
  try {
    return await one(
      `INSERT INTO users (name, email, password_hash, terms_accepted_at)
            VALUES ($1, $2, $3, now())
         RETURNING id, name, email`,
      [name, email, await hashPassword(password)],
    );
  } catch (error) {
    // Уникальный индекс решает гонку двух одновременных регистраций
    if (error.code === '23505') throw new AppError('EMAIL_TAKEN', 409);
    throw error;
  }
}

export async function authenticate({ email, password }) {
  const user = await one('SELECT id, password_hash, is_blocked FROM users WHERE email = $1', [email]);
  const valid = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !user.password_hash || !valid) throw new AppError('AUTH_FAILED', 401);
  if (user.is_blocked) throw new AppError('ACCOUNT_BLOCKED', 403);
  return user;
}

export const touchLogin = (id) => query('UPDATE users SET last_login_at = now() WHERE id = $1', [id]);

/** Вход через Google: по google_id, затем по подтверждённой Google почте, иначе новый аккаунт. */
export async function upsertGoogleUser({ googleId, email, name }) {
  const user =
    (await one('SELECT id, is_blocked FROM users WHERE google_id = $1', [googleId])) ??
    (await linkGoogle(googleId, email)) ??
    (await one(
      `INSERT INTO users (name, email, google_id, email_verified_at, terms_accepted_at)
            VALUES ($1, $2, $3, now(), now()) RETURNING id, is_blocked`,
      [name.slice(0, 100), email, googleId],
    ));
  if (user.is_blocked) throw new AppError('ACCOUNT_BLOCKED', 403);
  return user;
}

/**
 * Привязать Google к аккаунту с той же почтой.
 * Если почту аккаунта никто не подтверждал, его мог заранее создать кто-то другой
 * со своим паролем («захват до регистрации»). Google подтвердил, что почта принадлежит
 * входящему, поэтому чужой пароль стирается, а все чужие сессии завершаются.
 */
function linkGoogle(googleId, email) {
  return transaction(async (db) => {
    const { rows } = await db.query(`SELECT id, is_blocked, email_verified_at FROM users WHERE email = $1 FOR UPDATE`, [
      email,
    ]);
    const user = rows[0];
    if (!user) return null;

    if (!user.email_verified_at) {
      await db.query('UPDATE users SET password_hash = NULL WHERE id = $1', [user.id]);
      await db.query(`DELETE FROM sessions WHERE sess ->> 'userId' = $1`, [user.id]);
    }
    await db.query(
      `UPDATE users SET google_id = $1, email_verified_at = coalesce(email_verified_at, now()) WHERE id = $2`,
      [googleId, user.id],
    );
    return { id: user.id, is_blocked: user.is_blocked };
  });
}

export const markEmailVerified = (id) =>
  query('UPDATE users SET email_verified_at = coalesce(email_verified_at, now()) WHERE id = $1', [id]);

export const updateName = (id, name) => query('UPDATE users SET name = $1 WHERE id = $2', [name, id]);

export async function changePassword(id, current, next) {
  const user = await one('SELECT password_hash FROM users WHERE id = $1', [id]);
  // Если пароля ещё нет (вход через Google) — текущий не спрашиваем
  if (user.password_hash && !(await verifyPassword(current, user.password_hash))) {
    throw new AppError('WRONG_PASSWORD', 400);
  }
  await setPassword(id, next);
}

export async function setPassword(id, password) {
  await query('UPDATE users SET password_hash = $1 WHERE id = $2', [await hashPassword(password), id]);
}

/** Завершить все сессии пользователя, кроме текущей (после смены или сброса пароля). */
export const revokeSessions = (id, exceptSid = null) =>
  query(`DELETE FROM sessions WHERE sess ->> 'userId' = $1 AND sid IS DISTINCT FROM $2`, [id, exceptSid]);

export const setChannel = (id, channelId) => query('UPDATE users SET channel_id = $1 WHERE id = $2', [channelId, id]);

/** Удалить аккаунт со всеми данными. Платежи удаляются каскадом; журнал хранит действие без ссылки. */
export async function deleteAccount(id, password) {
  const user = await one('SELECT password_hash, role FROM users WHERE id = $1', [id]);
  if (user.role === 'admin') throw new AppError('FORBIDDEN', 403);
  if (user.password_hash && !(await verifyPassword(password ?? '', user.password_hash))) {
    throw new AppError('WRONG_PASSWORD', 400);
  }
  await transaction(async (db) => {
    await db.query(`DELETE FROM sessions WHERE sess ->> 'userId' = $1`, [id]);
    await db.query('DELETE FROM users WHERE id = $1', [id]);
  });
}

/** Все данные пользователя одним JSON — право на получение своих данных. */
export async function exportData(id) {
  const [profile, projects, payments, coach, snapshots] = await Promise.all([
    findById(id),
    query('SELECT title, tool, data, created_at FROM projects WHERE user_id = $1 ORDER BY created_at', [id]),
    query(
      'SELECT amount_cents, currency, status, created_at, paid_at FROM payments WHERE user_id = $1 ORDER BY created_at',
      [id],
    ),
    query('SELECT role, content, created_at FROM coach_messages WHERE user_id = $1 ORDER BY id', [id]),
    query('SELECT channel_id, day, subscribers, views, videos FROM channel_snapshots WHERE user_id = $1 ORDER BY day', [
      id,
    ]),
  ]);
  const { id: _id, ...account } = profile;
  return { exportedAt: new Date().toISOString(), account, projects, payments, coach, snapshots };
}

// ── Для админ-панели ─────────────────────────────────────────

export const list = (search = '') =>
  query(
    `${USER_SELECT}
      WHERE u.email ILIKE $1 OR u.name ILIKE $1
      ORDER BY u.created_at DESC
      LIMIT 100`,
    [`%${search.replace(/[%_\\]/g, '\\$&')}%`],
  );

export const setRole = (id, role) => query('UPDATE users SET role = $1 WHERE id = $2', [role, id]);

export const setBlocked = (id, blocked) => query('UPDATE users SET is_blocked = $1 WHERE id = $2', [blocked, id]);

export const stats = () =>
  one(`
    SELECT (SELECT count(*) FROM users)::int AS users,
           (SELECT count(*) FROM users WHERE created_at > now() - interval '7 days')::int AS new_week,
           (SELECT count(*) FROM users WHERE last_login_at > now() - interval '7 days')::int AS active_week,
           (SELECT count(*) FROM subscriptions WHERE current_period_end > now())::int AS pro,
           (SELECT coalesce(sum(amount_cents), 0) FROM payments
             WHERE status = 'paid' AND paid_at > now() - interval '30 days')::int AS revenue_month
  `);
