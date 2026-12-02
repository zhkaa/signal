/**
 * Регрессионные тесты на находки независимого аудита безопасности.
 * Каждый тест воспроизводит сценарий атаки и проверяет, что он больше не работает.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { SITE_HOST, client, makeAdmin, signUp, start } from './helpers.js';

let env;
before(async () => (env = await start()));
after(() => env.stop());

const htmx = { headers: { 'hx-request': 'true' } };

describe('вход и аккаунты', () => {
  test('подбор пароля не обходится пробелами и регистром почты', async () => {
    const { email } = await signUp();
    const browser = client();
    await browser.get('/login');
    const variants = [email, ` ${email}`, `${email} `, `\t${email}`, email.toUpperCase()];
    let last;
    for (let i = 0; i < 11; i++) {
      last = await browser.post('/login', { email: variants[i % variants.length], password: 'wrong-pass' });
    }
    assert.equal(last.status, 429);
  });

  test('успешный вход не расходует лимит попыток', async () => {
    const { email, password } = await signUp();
    for (let i = 0; i < 12; i++) {
      const browser = client();
      await browser.get('/login');
      assert.equal((await browser.post('/login', { email, password })).status, 303, `вход ${i + 1}`);
    }
  });

  test('Google в чужой неподтверждённый аккаунт стирает пароль захватчика и его сессии', async () => {
    const attacker = await signUp();
    const users = await import('#src/services/users.js');
    await users.upsertGoogleUser({ googleId: 'google-123', email: attacker.email, name: 'Жертва' });
    const row = await env.one('SELECT password_hash, email_verified_at FROM users WHERE id = $1', [attacker.id]);
    assert.equal(row.password_hash, null);
    assert.ok(row.email_verified_at);
    assert.equal((await attacker.browser.get('/dashboard')).status, 302, 'сессия захватчика завершена');
  });

  test('Google в подтверждённый аккаунт пароль владельца не трогает', async () => {
    const owner = await signUp();
    await env.query('UPDATE users SET email_verified_at = now() WHERE id = $1', [owner.id]);
    const users = await import('#src/services/users.js');
    await users.upsertGoogleUser({ googleId: 'google-456', email: owner.email, name: 'Владелец' });
    assert.ok((await env.one('SELECT password_hash FROM users WHERE id = $1', [owner.id])).password_hash);
  });

  test('повторная отправка письма считается по пользователю, а не общей корзиной', async () => {
    for (let i = 0; i < 6; i++) {
      const anon = client();
      await anon.get('/forgot-password');
      await anon.post('/forgot-password', { email: '' });
    }
    const { browser } = await signUp();
    assert.equal((await browser.post('/verify-email/resend', {}, htmx)).status, 200);
  });
});

describe('сессии и запросы', () => {
  test('лендинг и чужой Host не создают сессий в базе', async () => {
    const before = (await env.one('SELECT count(*)::int AS n FROM sessions')).n;
    for (let i = 0; i < 5; i++) {
      const site = await client(SITE_HOST).get('/');
      assert.equal(site.headers['set-cookie'], undefined);
      await client('evil.example').get('/');
    }
    assert.equal((await env.one('SELECT count(*)::int AS n FROM sessions')).n, before);
  });

  test('CSRF-токен с не-ASCII символами — 403, а не 500', async () => {
    const { browser } = await signUp();
    browser.setCsrf('é'.repeat(32));
    assert.equal((await browser.post('/settings/profile', { name: 'Имя Тест' })).status, 403);
  });

  test('тело больше 100 КБ отклоняется до обработки (413)', async () => {
    const { browser } = await signUp();
    assert.equal((await browser.post('/coach', { message: 'x'.repeat(200_000) }, htmx)).status, 413);
  });

  test('ошибка валидации не раскрывает внутренности', async () => {
    const { browser } = await signUp();
    const res = await browser.get('/projects/not-a-uuid');
    assert.equal(res.status, 422);
    assert.doesNotMatch(res.text, /node_modules|ZodError|at \S+\.js:\d+/);
  });
});

describe('оплата и лимиты', () => {
  test('чужой платёж нельзя подтвердить POST-запросом', async () => {
    const payer = await signUp();
    const [{ id }] = await env.query(
      `INSERT INTO payments (user_id, plan, amount_cents, provider) VALUES ($1, 'pro', 2499, 'test') RETURNING id`,
      [payer.id],
    );
    const stranger = await signUp();
    await stranger.browser.get('/billing');
    assert.equal((await stranger.browser.post(`/billing/test-checkout/${id}`, { result: 'success' })).status, 404);
    assert.equal((await env.one('SELECT status FROM payments WHERE id = $1', [id])).status, 'pending');
  });

  test('вебхук: повтор отбрасывается, неверная сумма не зачисляется', async () => {
    const billing = await import('#src/services/billing.js');
    const { id: userId } = await signUp();
    await env.query(
      `INSERT INTO payments (user_id, plan, amount_cents, provider, provider_ref)
            VALUES ($1, 'pro', 2499, 'test', 'ref-ok'), ($1, 'pro', 2499, 'test', 'ref-cheap')`,
      [userId],
    );
    const paid = { eventId: 'evt-ok', providerRef: 'ref-ok', status: 'paid', amountCents: 2499, currency: 'usd' };
    assert.equal(await billing.handleWebhookEvent('test', paid), 'paid');
    assert.equal(await billing.handleWebhookEvent('test', paid), 'duplicate');

    const cheap = { eventId: 'evt-cheap', providerRef: 'ref-cheap', status: 'paid', amountCents: 1 };
    assert.equal(await billing.handleWebhookEvent('test', cheap), 'ignored');
    assert.equal((await env.one(`SELECT status FROM payments WHERE provider_ref = 'ref-cheap'`)).status, 'pending');
  });

  test('параллельные сохранения не обходят лимит проектов Free', async () => {
    const { browser, id } = await signUp();
    await env.query(
      `INSERT INTO projects (user_id, title, tool, data)
       SELECT $1, 'p' || g, 'niches', '{"items":[],"query":"x"}' FROM generate_series(1, 8) g`,
      [id],
    );
    await browser.get('/research');
    const tokens = [];
    for (let i = 0; i < 5; i++) {
      const res = await browser.post('/research/keywords', { q: `тема ${i}` }, htmx);
      tokens.push(res.text.match(/name="token" value="([^"]+)"/)[1]);
    }
    await Promise.all(tokens.map((token, i) => browser.post('/projects', { token, title: `p${i}` }, htmx)));
    assert.equal((await env.one('SELECT count(*)::int AS n FROM projects WHERE user_id = $1', [id])).n, 10);
  });

  test('подбор конкурентов расходует дневной лимит', async () => {
    const { browser, id } = await signUp();
    await browser.get('/settings');
    await browser.post('/settings/channel', { ref: '@монтажзаминуту' }, htmx);
    await browser.get('/competitors/list', htmx);
    const { used } = await env.one(
      `SELECT coalesce(sum(count), 0)::int AS used FROM usage_counters WHERE user_id = $1 AND feature = 'research'`,
      [id],
    );
    assert.equal(used, 2); // подключение канала + подбор конкурентов
  });

  test('ссылка новости принимает только http(s)', async () => {
    const admin = await signUp();
    await makeAdmin(admin.id);
    await admin.browser.get('/admin');
    const res = await admin.browser.post(
      '/admin/news',
      { title: 'Тест', body: 'Текст новости', link: 'javascript:alert(1)' },
      htmx,
    );
    assert.equal(res.status, 422);
  });
});
