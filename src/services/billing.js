/**
 * Биллинг тарифа Pro.
 *
 * Жизненный цикл:
 *  1. createCheckout  — создаём платёж со статусом pending и отправляем на оплату.
 *  2. completePayment — провайдер подтвердил оплату: помечаем платёж paid и продлеваем
 *     Pro на месяц от конца текущего периода (досрочная оплата не сгорает).
 *  3. cancel / resume — выключить/включить автопродление. Pro работает до конца
 *     оплаченного периода в любом случае.
 * Продление на следующий месяц приходит от провайдера новым платежом через вебхук.
 */
import { one, query, transaction } from '#src/db/pool.js';
import { AppError } from '#src/lib/errors.js';
import { PLANS, PRO_PERIOD_MONTHS } from '#src/plans.js';
import { activeProvider } from './payments/index.js';

const PRO = PLANS.pro;

export async function createCheckout(user) {
  const provider = activeProvider();
  const payment = await one(
    `INSERT INTO payments (user_id, plan, amount_cents, currency, provider)
          VALUES ($1, $2, $3, $4, $5)
       RETURNING id, amount_cents, currency`,
    [user.id, PRO.id, PRO.priceCents, PRO.currency, provider.id],
  );

  const { url, providerRef } = await provider.createCheckout({ payment, user, plan: PRO });
  await query('UPDATE payments SET provider_ref = $1 WHERE id = $2', [providerRef, payment.id]);
  return url;
}

/**
 * Зачислить оплату. Идемпотентно: повторный вебхук по тому же платежу ничего не изменит.
 * @returns {Promise<boolean>} true, если платёж зачислен именно сейчас
 */
export function completePayment(ref) {
  return transaction((db) => completeIn(db, ref));
}

/**
 * Зачисление внутри уже открытой транзакции.
 * amountCents/currency (если провайдер их прислал) должны совпасть с суммой платежа.
 */
async function completeIn(db, { paymentId, provider, providerRef, amountCents, currency }) {
  {
    const { rows } = await db.query(
      `UPDATE payments SET status = 'paid', paid_at = now()
        WHERE status = 'pending' AND (id = $1 OR (provider = $2 AND provider_ref = $3))
          AND ($4::int IS NULL OR amount_cents = $4)
          AND ($5::text IS NULL OR currency = upper($5))
        RETURNING user_id, provider, provider_ref`,
      [paymentId ?? null, provider ?? null, providerRef ?? null, amountCents ?? null, currency ?? null],
    );
    const payment = rows[0];
    if (!payment) return false;

    await db.query(
      `INSERT INTO subscriptions (user_id, plan, status, current_period_end, provider, provider_ref)
            VALUES ($1, 'pro', 'active', now() + make_interval(months => $2), $3, $4)
       ON CONFLICT (user_id) DO UPDATE SET
            status = 'active',
            current_period_end = greatest(subscriptions.current_period_end, now()) + make_interval(months => $2),
            provider = EXCLUDED.provider,
            provider_ref = EXCLUDED.provider_ref,
            updated_at = now()`,
      [payment.user_id, PRO_PERIOD_MONTHS, payment.provider, payment.provider_ref],
    );
    return true;
  }
}

/**
 * Обработать событие вебхука одной транзакцией: отметка «событие получено» и зачисление
 * вместе. Если зачисление упадёт, отметка откатится и повтор от провайдера пройдёт заново.
 * @returns {Promise<'duplicate'|'paid'|'failed'|'ignored'>}
 */
export function handleWebhookEvent(providerId, event) {
  return transaction(async (db) => {
    const { rows } = await db.query(
      `INSERT INTO webhook_events (provider, event_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING event_id`,
      [providerId, String(event.eventId)],
    );
    if (!rows.length) return 'duplicate';

    const ref = {
      provider: providerId,
      providerRef: event.providerRef,
      amountCents: event.amountCents,
      currency: event.currency,
    };
    if (event.status === 'paid') return (await completeIn(db, ref)) ? 'paid' : 'ignored';
    if (event.status === 'failed') {
      await db.query(
        `UPDATE payments SET status = 'failed' WHERE status = 'pending' AND provider = $1 AND provider_ref = $2`,
        [providerId, event.providerRef],
      );
      return 'failed';
    }
    return 'ignored';
  });
}

export const failPayment = ({ paymentId, provider, providerRef }) =>
  query(
    `UPDATE payments SET status = 'failed'
      WHERE status = 'pending' AND (id = $1 OR (provider = $2 AND provider_ref = $3))`,
    [paymentId ?? null, provider ?? null, providerRef ?? null],
  );

/** Платёж пользователя, ожидающий оплаты (для тестовой страницы оплаты). */
export async function pendingPayment(userId, paymentId) {
  const payment = await one(`SELECT id, amount_cents, currency, status FROM payments WHERE id = $1 AND user_id = $2`, [
    paymentId,
    userId,
  ]);
  if (!payment) throw new AppError('NOT_FOUND', 404);
  return payment;
}

export const cancel = (userId) =>
  query(`UPDATE subscriptions SET status = 'canceled', updated_at = now() WHERE user_id = $1`, [userId]);

export const resume = (userId) =>
  query(
    `UPDATE subscriptions SET status = 'active', updated_at = now()
      WHERE user_id = $1 AND current_period_end > now()`,
    [userId],
  );

export const history = (userId) =>
  query(
    `SELECT id, amount_cents, currency, status, provider, created_at, paid_at
       FROM payments WHERE user_id = $1 AND status <> 'pending'
      ORDER BY created_at DESC LIMIT 24`,
    [userId],
  );

/** Отметить событие вебхука обработанным. false — такое событие уже было. */
export async function claimWebhookEvent(provider, eventId) {
  const row = await one(
    `INSERT INTO webhook_events (provider, event_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING event_id`,
    [provider, String(eventId)],
  );
  return Boolean(row);
}

// ── Ручное управление из админ-панели ────────────────────────

/** Выдать Pro на N дней (подарок, компенсация, партнёрство). */
export const grant = (userId, days) =>
  query(
    `INSERT INTO subscriptions (user_id, plan, status, current_period_end, provider)
          VALUES ($1, 'pro', 'canceled', now() + make_interval(days => $2), 'manual')
     ON CONFLICT (user_id) DO UPDATE SET
          current_period_end = greatest(subscriptions.current_period_end, now()) + make_interval(days => $2),
          updated_at = now()`,
    [userId, days],
  );

/** Немедленно отключить Pro. */
export const revoke = (userId) =>
  query(
    `UPDATE subscriptions SET current_period_end = now(), status = 'canceled', updated_at = now()
      WHERE user_id = $1`,
    [userId],
  );
