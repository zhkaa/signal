/**
 * Создаёт первого администратора из ADMIN_EMAIL / ADMIN_PASSWORD.
 * Запуск: npm run db:seed
 *
 * Безопасность: если аккаунт с этой почтой уже существует и он НЕ админ, скрипт
 * ничего не делает и завершается с ошибкой. Иначе любой мог бы заранее
 * зарегистрировать почту админа со своим паролем и получить права после запуска.
 * Чтобы осознанно сделать существующий аккаунт админом, запустите с --reset:
 * пароль заменится на ADMIN_PASSWORD, все его сессии завершатся.
 */
import { config } from '#src/config.js';
import { one, pool, query } from '#src/db/pool.js';
import { hashPassword } from '#src/lib/password.js';

const { email, password } = config.admin;
const reset = process.argv.includes('--reset');
const existing = await one('SELECT id, role FROM users WHERE email = $1', [email]);

if (!existing) {
  await query(
    `INSERT INTO users (email, name, password_hash, role, email_verified_at, terms_accepted_at)
          VALUES ($1, 'Админ', $2, 'admin', now(), now())`,
    [email, await hashPassword(password)],
  );
  console.log(`✔ Администратор создан: ${email} (пароль — ADMIN_PASSWORD из .env)`);
} else if (existing.role === 'admin' && !reset) {
  // Почта администратора задана владельцем в .env — считаем её подтверждённой
  await query('UPDATE users SET email_verified_at = coalesce(email_verified_at, now()) WHERE id = $1', [existing.id]);
  console.log(`✔ ${email} уже администратор`);
} else if (reset) {
  await query(
    `UPDATE users SET role = 'admin', password_hash = $2, google_id = NULL,
                      email_verified_at = coalesce(email_verified_at, now()), is_blocked = false
      WHERE id = $1`,
    [existing.id, await hashPassword(password)],
  );
  await query(`DELETE FROM sessions WHERE sess ->> 'userId' = $1`, [existing.id]);
  console.log(`✔ ${email} — администратор, пароль заменён на ADMIN_PASSWORD, старые сессии завершены`);
} else {
  console.error(
    `✖ Аккаунт ${email} уже зарегистрирован обычным пользователем — права не выдаю.\n` +
      '  Если это ваш аккаунт, запустите: node scripts/seed.js --reset',
  );
  process.exitCode = 1;
}

await pool.end();
