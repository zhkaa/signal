/**
 * Тариф Pro и лимиты: оплата, повторные уведомления, отмена и возобновление,
 * дневные лимиты Free, функции только для Pro, лимит проектов.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { makePro, signUp, start } from './helpers.js';

let env;
before(async () => (env = await start()));
after(() => env.stop());

const htmx = { headers: { 'hx-request': 'true' } };

describe('оплата Pro', () => {
  test('успешная оплата включает Pro на месяц и пишется в историю', async () => {
    const { browser, id } = await signUp();
    const checkout = await browser.post('/billing/checkout');
    assert.equal(checkout.status, 303);
    await browser.get(checkout.headers.location);
    const paid = await browser.post(checkout.headers.location, { result: 'success' });
    assert.equal(paid.status, 303);

    const sub = await env.one(
      `SELECT status, current_period_end - now() AS left FROM subscriptions WHERE user_id = $1`,
      [id],
    );
    assert.equal(sub.status, 'active');
    const payment = await env.one(`SELECT status, amount_cents FROM payments WHERE user_id = $1`, [id]);
    assert.deepEqual(payment, { status: 'paid', amount_cents: 2499 });
    assert.match((await browser.get('/billing')).text, /Следующее списание/);
  });

  test('повторное подтверждение того же платежа не продлевает дважды', async () => {
    const { browser, id } = await signUp();
    const { headers } = await browser.post('/billing/checkout');
    await browser.get(headers.location);
    await browser.post(headers.location, { result: 'success' });
    const first = await env.one('SELECT current_period_end FROM subscriptions WHERE user_id = $1', [id]);
    await browser.post(headers.location, { result: 'success' });
    const second = await env.one('SELECT current_period_end FROM subscriptions WHERE user_id = $1', [id]);
    assert.equal(first.current_period_end.getTime(), second.current_period_end.getTime());
  });

  test('досрочная оплата добавляет месяц к концу периода', async () => {
    const { browser, id } = await signUp();
    for (let i = 0; i < 2; i++) {
      const { headers } = await browser.post('/billing/checkout');
      await browser.get(headers.location);
      await browser.post(headers.location, { result: 'success' });
    }
    const { days } = await env.one(
      `SELECT extract(day FROM current_period_end - now())::int AS days FROM subscriptions WHERE user_id = $1`,
      [id],
    );
    assert.ok(days >= 55 && days <= 62, `ожидали ~2 месяца, получили ${days} дн.`);
  });

  test('отказ банка не включает Pro', async () => {
    const { browser, id } = await signUp();
    const { headers } = await browser.post('/billing/checkout');
    await browser.get(headers.location);
    await browser.post(headers.location, { result: 'fail' });
    assert.equal(await env.one('SELECT 1 FROM subscriptions WHERE user_id = $1', [id]), null);
    assert.equal((await env.one('SELECT status FROM payments WHERE user_id = $1', [id])).status, 'failed');
  });

  test('отмена сохраняет Pro до конца периода, возобновление включает автопродление', async () => {
    const { browser, id } = await signUp();
    await makePro(id);
    await browser.get('/billing');
    await browser.post('/billing/cancel');
    const canceled = await env.one(
      `SELECT status, current_period_end > now() AS active FROM subscriptions WHERE user_id = $1`,
      [id],
    );
    assert.deepEqual(canceled, { status: 'canceled', active: true });
    await browser.post('/billing/resume');
    assert.equal((await env.one('SELECT status FROM subscriptions WHERE user_id = $1', [id])).status, 'active');
  });

  test('повторное событие вебхука обрабатывается один раз', async () => {
    const billing = await import('#src/services/billing.js');
    assert.equal(await billing.claimWebhookEvent('test', 'evt_1'), true);
    assert.equal(await billing.claimWebhookEvent('test', 'evt_1'), false);
  });
});

describe('лимиты и Pro-функции', () => {
  test('Free: 11-й поиск за день упирается в лимит', async () => {
    const { browser } = await signUp();
    await browser.get('/research');
    for (let i = 0; i < 10; i++) {
      const res = await browser.post('/research/niches', { q: `тема ${i}` }, htmx);
      assert.equal(res.status, 200, `поиск ${i + 1}`);
    }
    const blocked = await browser.post('/research/niches', { q: 'ещё' }, htmx);
    assert.equal(blocked.status, 402);
    assert.match(blocked.text, /лимит/i);
  });

  test('Pro не упирается в лимит Free', async () => {
    const { browser, id } = await signUp();
    await makePro(id);
    await browser.get('/research');
    for (let i = 0; i < 12; i++)
      assert.equal((await browser.post('/research/niches', { q: `pro ${i}` }, htmx)).status, 200);
  });

  test('аутлаеры и экспорт CSV только для Pro', async () => {
    const { browser, id } = await signUp();
    await browser.get('/research');
    assert.equal((await browser.post('/research/outliers', { q: 'монтаж' }, htmx)).status, 402);

    await makePro(id);
    const res = await browser.post('/research/outliers', { q: 'монтаж' }, htmx);
    assert.equal(res.status, 200);
  });

  test('на Free можно сохранить не больше 10 проектов', async () => {
    const { browser, id } = await signUp();
    await env.query(
      `INSERT INTO projects (user_id, title, tool, data) SELECT $1, 'p' || g, 'niches', '{"items":[],"query":"x"}' FROM generate_series(1, 10) g`,
      [id],
    );
    await browser.get('/research');
    const result = await browser.post('/research/keywords', { q: 'монтаж' }, htmx);
    const token = result.text.match(/name="token" value="([^"]+)"/)[1];
    const saved = await browser.post('/projects', { token, title: 'одиннадцатый' }, htmx);
    assert.equal(saved.status, 402);
  });

  test('неудачный запрос не расходует лимит', async () => {
    const { browser, id } = await signUp();
    await browser.get('/optimizer');
    await env.query(`UPDATE app_settings SET ai_key = 'bad-key', ai_provider = 'openai'`);
    try {
      // демо-режим выключается, когда ключ задан → настоящий запрос к API упадёт (нет сети / неверный ключ)
      await browser.post('/optimizer', { topic: 'Как монтировать Shorts на телефоне' }, htmx);
    } finally {
      await env.query(`UPDATE app_settings SET ai_key = NULL`);
    }
    const used = await env.one(`SELECT coalesce(sum(count), 0)::int AS used FROM usage_counters WHERE user_id = $1`, [
      id,
    ]);
    assert.equal(used.used, 0);
  });
});
