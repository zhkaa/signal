/**
 * Сквозные проверки работы сайта: все страницы открываются, инструменты выдают
 * результаты (на демо-данных), проекты сохраняются, аккаунт выгружается и удаляется.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { SITE_HOST, client, makeAdmin, makePro, signUp, start } from './helpers.js';

let env;
before(async () => (env = await start()));
after(() => env.stop());

const htmx = { headers: { 'hx-request': 'true' } };
const noRenderError = (res) =>
  assert.doesNotMatch(res.text, /Template render error|undefined is not|\[object Object\]/);

describe('лендинг', () => {
  for (const path of ['/', '/pricing']) {
    test(`${path} открывается`, async () => {
      const res = await client(SITE_HOST).get(path);
      assert.equal(res.status, 200);
      noRenderError(res);
    });
  }

  test('несуществующая страница — 404 в оформлении лендинга', async () => {
    const res = await client(SITE_HOST).get('/no-such-page');
    assert.equal(res.status, 404);
    noRenderError(res);
  });
});

describe('страницы кабинета', () => {
  const PAGES = [
    '/dashboard',
    '/research',
    '/research?tab=outliers',
    '/research?tab=keywords',
    '/competitors',
    '/optimizer',
    '/coach',
    '/analytics',
    '/goals',
    '/projects',
    '/settings',
    '/billing',
  ];

  test('Free и Pro видят все страницы', async () => {
    const free = await signUp();
    const pro = await signUp();
    await makePro(pro.id);
    for (const { browser } of [free, pro]) {
      for (const path of PAGES) {
        const res = await browser.get(path);
        assert.equal(res.status, 200, path);
        noRenderError(res);
      }
    }
  });

  test('админка открывается со всеми блоками', async () => {
    const admin = await signUp();
    await makeAdmin(admin.id);
    const res = await admin.browser.get('/admin');
    assert.equal(res.status, 200);
    noRenderError(res);
  });

  test('ленивые блоки с подключённым каналом (демо-данные)', async () => {
    const { browser } = await signUp();
    await browser.get('/settings');
    const connected = await browser.post('/settings/channel', { ref: '@монтажзаминуту' }, htmx);
    assert.equal(connected.status, 200, connected.text.slice(0, 200));
    for (const path of [
      '/dashboard/channel',
      '/dashboard/trends',
      '/dashboard/ideas',
      '/analytics/data',
      '/goals/data',
      '/competitors/list',
    ]) {
      const res = await browser.get(path, htmx);
      assert.equal(res.status, 200, path);
      noRenderError(res);
    }
  });
});

describe('инструменты', () => {
  test('ниши → сохранить проект → открыть → удалить', async () => {
    const { browser } = await signUp();
    await browser.get('/research');
    const result = await browser.post('/research/niches', { q: 'монтаж видео', language: 'ru' }, htmx);
    assert.equal(result.status, 200);
    assert.match(result.text, /монтаж видео/);

    const token = result.text.match(/name="token" value="([^"]+)"/)[1];
    const saved = await browser.post('/projects', { token, title: 'Мой проект' }, htmx);
    assert.equal(saved.status, 200);
    const projectId = saved.text.match(/\/projects\/([0-9a-f-]{36})/)[1];

    const page = await browser.get(`/projects/${projectId}`);
    assert.equal(page.status, 200);
    assert.match(page.text, /Мой проект/);

    assert.equal((await browser.delete(`/projects/${projectId}`, htmx)).status, 200);
    assert.equal((await browser.get(`/projects/${projectId}`)).status, 404);
  });

  test('оптимизатор, коуч и ключевые слова отвечают', async () => {
    const { browser } = await signUp();
    await browser.get('/optimizer');
    const pack = await browser.post(
      '/optimizer',
      { topic: 'Монтаж Shorts на телефоне в CapCut', format: 'shorts' },
      htmx,
    );
    assert.equal(pack.status, 200);
    const coach = await browser.post('/coach', { message: 'Что снять на этой неделе?' }, htmx);
    assert.equal(coach.status, 200);
    assert.match(coach.text, /Коуч|коуч/);
    const keywords = await browser.post('/research/keywords', { q: 'монтаж' }, htmx);
    assert.equal(keywords.status, 200);
  });

  test('экспорт проекта в CSV у Pro', async () => {
    const { browser, id } = await signUp();
    await makePro(id);
    const [{ id: projectId }] = await env.query(
      `INSERT INTO projects (user_id, title, tool, data) VALUES ($1, 't', 'niches', $2) RETURNING id`,
      [id, JSON.stringify({ query: 'x', items: [{ title: 'тема', medianViews: 10, videos: 1, channels: 1 }] })],
    );
    const res = await browser.get(`/projects/${projectId}/export.csv`);
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /text\/csv/);
    assert.match(res.text, /тема/);
  });
});

describe('аккаунт', () => {
  test('регистрация отправляет письмо, ссылка подтверждает почту', async () => {
    const { email, id } = await signUp();
    const mail = env.outbox.findLast((m) => m.to === email && m.template === 'verify-email');
    assert.ok(mail, 'письмо не отправлено');
    const token = new URL(mail.data.link).searchParams.get('token');
    const res = await client().get(`/verify-email?token=${token}`);
    assert.equal(res.status, 200);
    assert.ok((await env.one('SELECT email_verified_at FROM users WHERE id = $1', [id])).email_verified_at);
  });

  test('выгрузка своих данных', async () => {
    const { browser, email } = await signUp();
    const res = await browser.get('/settings/export.json');
    assert.equal(res.status, 200);
    const data = JSON.parse(res.text);
    assert.equal(data.account.email, email);
    assert.equal(data.account.password_hash, undefined);
  });

  test('удаление аккаунта требует пароль и слово «удалить»', async () => {
    const { browser, id, password } = await signUp();
    await browser.get('/settings');
    assert.equal((await browser.post('/settings/delete', { password, confirm: 'нет' }, htmx)).status, 422);
    assert.equal((await browser.post('/settings/delete', { password: 'wrong', confirm: 'удалить' }, htmx)).status, 400);
    const ok = await browser.post('/settings/delete', { password, confirm: 'удалить' }, htmx);
    assert.equal(ok.status, 200);
    assert.ok(ok.headers['hx-redirect']);
    assert.equal(await env.one('SELECT 1 FROM users WHERE id = $1', [id]), null);
  });

  test('смена пароля завершает другие сессии, текущая остаётся', async () => {
    const { browser, email, password } = await signUp();
    const other = client();
    await other.get('/login');
    await other.post('/login', { email, password });
    assert.equal((await other.get('/dashboard')).status, 200);

    await browser.get('/settings');
    const res = await browser.post('/settings/password', { current: password, next: 'changed-pass-1' }, htmx);
    assert.equal(res.status, 200);
    assert.equal((await browser.get('/dashboard')).status, 200, 'текущая сессия жива');
    assert.equal((await other.get('/dashboard')).status, 302, 'другая сессия завершена');
  });
});
