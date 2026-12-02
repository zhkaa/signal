/**
 * Тариф и оплата: текущий план, лимиты, история платежей,
 * оформление/отмена Pro, тестовая страница оплаты и вебхуки провайдеров.
 */
import express, { Router } from 'express';
import { config } from '#src/config.js';
import { AppError } from '#src/lib/errors.js';
import { fields, parse } from '#src/lib/validate.js';
import * as audit from '#src/services/audit.js';
import * as billing from '#src/services/billing.js';
import { getProvider } from '#src/services/payments/index.js';
import * as usage from '#src/services/usage.js';

const router = Router();

router.get('/', async (req, res) => {
  const [usageToday, payments] = await Promise.all([usage.summary(req.user), billing.history(req.user.id)]);
  res.render('work/billing/index.njk', { usage: usageToday, payments, status: req.query.status });
});

// Кнопка «Перейти на Pro» → страница оплаты провайдера.
// HX-Redirect нужен, чтобы htmx сделал полный переход (в т.ч. на внешний сайт оплаты).
router.post('/checkout', async (req, res) => {
  // Тестовый провайдер в продакшене выключен: пока не подключена настоящая оплата, Pro выдаёт админ
  if (config.isProd && config.paymentProvider === 'test') throw new AppError('PAYMENTS_DISABLED', 503);
  const url = await billing.createCheckout(req.user);
  if (req.get('HX-Request')) res.set('HX-Redirect', url).end();
  else res.redirect(303, url);
});

router.post('/cancel', async (req, res) => {
  await billing.cancel(req.user.id);
  await audit.record({ action: 'billing.cancel', actorId: req.user.id, ip: req.ip });
  res.redirect(303, '/billing');
});

router.post('/resume', async (req, res) => {
  await billing.resume(req.user.id);
  await audit.record({ action: 'billing.resume', actorId: req.user.id, ip: req.ip });
  res.redirect(303, '/billing');
});

// ── Тестовая оплата (только PAYMENT_PROVIDER=test и не в продакшене) ──

const testOnly = (req, res, next) =>
  config.paymentProvider === 'test' && !config.isProd ? next() : next(new AppError('NOT_FOUND', 404));

router.get('/test-checkout/:id', testOnly, async (req, res) => {
  const payment = await billing.pendingPayment(req.user.id, parse(fields.uuid, req.params.id));
  res.render('work/billing/test-checkout.njk', { payment });
});

router.post('/test-checkout/:id', testOnly, async (req, res) => {
  const payment = await billing.pendingPayment(req.user.id, parse(fields.uuid, req.params.id));
  if (req.body.result === 'success') {
    if (await billing.completePayment({ paymentId: payment.id })) {
      await audit.record({ action: 'billing.paid', actorId: req.user.id, targetType: 'payment', targetId: payment.id });
    }
    res.redirect(303, '/billing?status=success');
  } else {
    await billing.failPayment({ paymentId: payment.id });
    res.redirect(303, '/billing?status=failed');
  }
});

export default router;

// ── Вебхуки (без сессии и CSRF, подлинность проверяет провайдер) ──

export const webhooks = Router();

webhooks.post('/:provider', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  const provider = getProvider(req.params.provider);
  if (!provider) return res.status(404).end();

  const event = await provider.parseWebhook(req);
  if (!event) return res.status(400).json({ received: false });

  // Провайдеры повторяют уведомления: событие с тем же id обрабатываем один раз
  // (отметка события и зачисление — одна транзакция, см. billing.handleWebhookEvent)
  const outcome = await billing.handleWebhookEvent(provider.id, event);
  if (outcome === 'paid') {
    await audit.record({
      action: 'billing.paid',
      targetType: 'payment',
      targetId: event.providerRef,
      meta: { provider: provider.id },
    });
  }
  res.json({ received: true, outcome });
});
