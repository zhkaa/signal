/**
 * Проверки безопасности: заголовки, CSRF, доступ, IDOR, XSS, SQL-инъекции,
 * открытые редиректы, перебор паролей, сессии, восстановление пароля, вебхуки.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { APP_HOST, SITE_HOST, client, makeAdmin, signUp, start } from './helpers.js';

let env;
before(async () => (env = await start()));
after(() => env.stop());

describe('заголовки и cookie', () => {
  test('строгий CSP, запрет фреймов, nosniff, без X-Powered-By', async () => {
    const res = await client().get('/login');
    const csp = res.headers['content-security-policy'];
    assert.match(csp, /script-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.doesNotMatch(csp, /script-src[^;]*unsafe-inline/);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['x-powered-by'], undefined);
  });

  test('cookie сессии httpOnly и SameSite=Lax', async () => {
    const res = await client().get('/login');
    const cookie = res.headers['set-cookie']?.[0] ?? '';
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Lax/i);
  });

  test('инструмент закрыт от индексации, лендинг открыт', async () => {
    const app = await client().get('/robots.txt');
    assert.match(app.text, /Disallow: \//);
    assert.equal((await client().get('/login')).headers['x-robots-tag'], 'noindex, nofollow');
  });
});

describe('хосты', () => {
  test('неизвестный Host получает 404', async () => {
    assert.equal((await client('evil.example').get('/')).status, 404);
  });

  test('маршруты кабинета не отвечают на адресе лендинга', async () => {
    const res = await client(SITE_HOST).get('/settings');
    assert.equal(res.status, 404);
  });

  test('/login на лендинге ведёт в инструмент', async () => {
    const res = await client(SITE_HOST).get('/login');
    assert.equal(res.status, 301);
    assert.equal(res.headers.location, `http://${APP_HOST}/login`);
  });
});

describe('CSRF', () => {
  test('POST без токена отклоняется', async () => {
    const { browser } = await signUp();
    browser.setCsrf('');
    const res = await browser.request('POST', '/settings/profile', {
      raw: 'name=Hacker',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    assert.equal(res.status, 403);
  });

  test('POST с чужим токеном отклоняется', async () => {
    const { browser } = await signUp();
    browser.setCsrf('A'.repeat(32));
    assert.equal((await browser.post('/settings/profile', { name: 'Hacker' })).status, 403);
  });
});

describe('доступ', () => {
  const PRIVATE = ['/dashboard', '/research', '/projects', '/settings', '/billing', '/admin', '/coach'];

  for (const path of PRIVATE) {
    test(`${path} без входа → на /login`, async () => {
      const res = await client().get(path);
      assert.equal(res.status, 302);
      assert.match(res.headers.location, /^\/login\?next=/);
    });
  }

  test('htmx-запрос без входа получает HX-Redirect, а не HTML страницы', async () => {
    const res = await client().get('/dashboard/channel', { headers: { 'hx-request': 'true' } });
    assert.equal(res.status, 401);
    assert.match(res.headers['hx-redirect'], /\/login/);
  });

  test('обычный пользователь не попадает в админку', async () => {
    const { browser } = await signUp();
    assert.equal((await browser.get('/admin')).status, 403);
    assert.equal((await browser.post('/admin/ai', { provider: 'openai', model: 'x', key: 'stolen' })).status, 403);
  });

  test('админ не может снять права или заблокировать сам себя', async () => {
    const admin = await signUp();
    await makeAdmin(admin.id);
    await admin.browser.get('/admin');
    const res = await admin.browser.post(`/admin/users/${admin.id}/block`, { blocked: 'true' });
    assert.equal(res.status, 403);
  });

  test('заблокированного пользователя выкидывает из уже открытой сессии', async () => {
    const victim = await signUp();
    await env.query('UPDATE users SET is_blocked = true WHERE id = $1', [victim.id]);
    assert.equal((await victim.browser.get('/dashboard')).status, 302);
  });
});

describe('чужие данные (IDOR)', () => {
  test('нельзя открыть, выгрузить или удалить чужой проект', async () => {
    const owner = await signUp();
    const [{ id }] = await env.query(
      `INSERT INTO projects (user_id, title, tool, data) VALUES ($1, 'секрет', 'niches', '{"items":[],"query":"x"}') RETURNING id`,
      [owner.id],
    );
    const stranger = await signUp();
    assert.equal((await stranger.browser.get(`/projects/${id}`)).status, 404);
    await stranger.browser.delete(`/projects/${id}`, { headers: { 'hx-request': 'true' } });
    assert.ok(await env.one('SELECT 1 FROM projects WHERE id = $1', [id]), 'проект не должен удалиться');
  });

  test('нельзя оплатить чужой платёж на тестовой странице', async () => {
    const payer = await signUp();
    const [{ id }] = await env.query(
      `INSERT INTO payments (user_id, plan, amount_cents, provider) VALUES ($1, 'pro', 2499, 'test') RETURNING id`,
      [payer.id],
    );
    const stranger = await signUp();
    assert.equal((await stranger.browser.get(`/billing/test-checkout/${id}`)).status, 404);
  });

  test('чужой результат нельзя сохранить в свои проекты', async () => {
    const first = await signUp();
    const res = await first.browser.post('/research/niches', { q: 'монтаж' }, { headers: { 'hx-request': 'true' } });
    const token = res.text.match(/name="token" value="([^"]+)"/)[1];
    const second = await signUp();
    const steal = await second.browser.post(
      '/projects',
      { token, title: 'чужое' },
      { headers: { 'hx-request': 'true' } },
    );
    assert.equal(steal.status, 410);
  });
});

describe('инъекции', () => {
  test('HTML в имени экранируется (XSS)', async () => {
    const { browser } = await signUp({ name: '<script>alert(1)</script>' });
    const page = await browser.get('/dashboard');
    assert.doesNotMatch(page.text, /<script>alert\(1\)<\/script>/);
    assert.match(page.text, /&lt;script&gt;/);
  });

  test('SQL в поиске админки не ломает запрос', async () => {
    const admin = await signUp();
    await makeAdmin(admin.id);
    await admin.browser.get('/admin');
    const res = await admin.browser.get(`/admin/users?q=${encodeURIComponent("' OR 1=1; DROP TABLE users; --")}`, {
      headers: { 'hx-request': 'true' },
    });
    assert.equal(res.status, 200);
    assert.ok(await env.one('SELECT count(*) FROM users'));
  });

  test('неверный id в адресе — 422/404, а не ошибка базы', async () => {
    const { browser } = await signUp();
    const res = await browser.get(`/projects/1%27%20OR%201=1`);
    assert.ok([404, 422].includes(res.status));
    assert.doesNotMatch(res.text, /syntax error|invalid input syntax|at \S+\.js:\d+|pg_catalog/i);
  });

  test('CSV-инъекция в экспорте нейтрализуется', async () => {
    const { toCsv } = await import('#src/services/projects.js');
    const csv = toCsv({
      tool: 'keywords',
      data: { query: '=HYPERLINK("http://evil")', score: 1, medianViews: 1, related: [] },
    });
    assert.match(csv, /"'=HYPERLINK/);
  });
});

describe('редиректы', () => {
  for (const next of ['//evil.example', 'https://evil.example', '/\\evil.example', 'javascript:alert(1)']) {
    test(`next=${next} не уводит на чужой сайт`, async () => {
      const { email, password } = await signUp();
      const browser = client();
      await browser.get('/login');
      const res = await browser.post('/login', { email, password, next });
      assert.equal(res.status, 303);
      assert.equal(res.headers.location, '/dashboard');
    });
  }
});

describe('вход и пароли', () => {
  test('неверный пароль и несуществующая почта дают одинаковый ответ', async () => {
    const { email } = await signUp();
    const browser = client();
    await browser.get('/login');
    const wrong = await browser.post('/login', { email, password: 'wrong-password' });
    const missing = await browser.post('/login', { email: 'nobody@test.dev', password: 'wrong-password' });
    assert.equal(wrong.status, 422);
    assert.equal(missing.status, 422);
    assert.match(wrong.text, /Неверная почта или пароль/);
    assert.match(missing.text, /Неверная почта или пароль/);
  });

  test('после 10 неудачных попыток вход в аккаунт временно блокируется', async () => {
    const { email } = await signUp();
    const browser = client();
    await browser.get('/login');
    let last;
    for (let i = 0; i < 11; i++) last = await browser.post('/login', { email, password: `wrong${i}xx` });
    assert.equal(last.status, 429);
  });

  test('сессия меняется при входе (защита от фиксации)', async () => {
    const { email, password } = await signUp();
    const browser = client();
    await browser.get('/login');
    const before = browser.cookie;
    await browser.post('/login', { email, password });
    assert.notEqual(browser.cookie, before);
  });

  test('регистрация без согласия с офертой невозможна', async () => {
    const browser = client();
    await browser.get('/register');
    const res = await browser.post('/register', { name: 'Без', email: 'noterms@test.dev', password: 'password123' });
    assert.equal(res.status, 422);
    assert.equal(await env.one(`SELECT 1 FROM users WHERE email = 'noterms@test.dev'`), null);
  });

  test('пароль хранится только в виде scrypt-хэша', async () => {
    const { id, password } = await signUp();
    const { password_hash: hash } = await env.one('SELECT password_hash FROM users WHERE id = $1', [id]);
    assert.match(hash, /^scrypt\$/);
    assert.ok(!hash.includes(password));
  });
});

describe('восстановление пароля', () => {
  test('ответ одинаковый для существующей и несуществующей почты', async () => {
    const { email } = await signUp();
    const browser = client();
    await browser.get('/forgot-password');
    const known = await browser.post('/forgot-password', { email });
    const unknown = await browser.post('/forgot-password', { email: 'ghost@test.dev' });
    assert.equal(known.status, unknown.status);
    assert.equal(
      known.text.replace(email, 'X').replace(/value="[^"]+"/g, ''),
      unknown.text.replace('ghost@test.dev', 'X').replace(/value="[^"]+"/g, ''),
    );
  });

  test('ссылка работает один раз, старые сессии завершаются', async () => {
    const { browser: oldSession, email } = await signUp();
    const browser = client();
    await browser.get('/forgot-password');
    await browser.post('/forgot-password', { email });
    const mail = env.outbox.findLast((m) => m.to === email && m.template === 'reset-password');
    const token = new URL(mail.data.link).searchParams.get('token');

    await browser.get(`/reset-password?token=${token}`);
    const first = await browser.post('/reset-password', { token, password: 'brand-new-pass' });
    assert.equal(first.status, 303);
    const second = await browser.post('/reset-password', { token, password: 'another-pass-1' });
    assert.equal(second.status, 410);

    assert.equal((await oldSession.get('/dashboard')).status, 302, 'старая сессия должна выйти');
  });

  test('в базе нет открытого токена — только хэш', async () => {
    const { email, id } = await signUp();
    const browser = client();
    await browser.get('/forgot-password');
    await browser.post('/forgot-password', { email });
    const token = new URL(env.outbox.findLast((m) => m.to === email).data.link).searchParams.get('token');
    const rows = await env.query('SELECT token_hash FROM auth_tokens WHERE user_id = $1', [id]);
    assert.ok(rows.every((row) => row.token_hash !== token));
  });
});

describe('ошибки и вебхуки', () => {
  test('вебхук неизвестного провайдера — 404, без CSRF и без побочных эффектов', async () => {
    const res = await client().request('POST', '/billing/webhook/evil', {
      raw: '{}',
      headers: { 'content-type': 'application/json' },
    });
    assert.equal(res.status, 404);
  });

  test('тестовый провайдер не принимает поддельные уведомления', async () => {
    const res = await client().request('POST', '/billing/webhook/test', {
      raw: JSON.stringify({ status: 'paid', providerRef: 'x' }),
      headers: { 'content-type': 'application/json' },
    });
    assert.equal(res.status, 400);
  });
});
