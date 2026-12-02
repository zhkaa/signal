/**
 * Общая подготовка для тестов: своя база PostgreSQL в памяти (PGlite), миграции,
 * запущенный сервер и HTTP-клиент с cookie, CSRF-токеном и нужным Host.
 * Внешние сервисы не нужны: YouTube и AI работают в демо-режиме.
 */
import http from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

export const SITE_HOST = 'signal.test';
export const APP_HOST = 'work.signal.test';

let started;

/** Поднять базу и сервер один раз на файл тестов. */
export async function start() {
  if (started) return started;

  const db = await PGlite.create();
  const socket = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1', maxConnections: 20 });
  await socket.start();
  const port = socket.server?.address?.().port ?? Number(String(socket.getServerConn()).split(':').pop());

  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`,
    SESSION_SECRET: 'test-secret-test-secret-test-secret-123',
    SITE_URL: `http://${SITE_HOST}`,
    APP_URL: `http://${APP_HOST}`,
    DEMO_DATA: 'true',
    PAYMENT_PROVIDER: 'test',
    YOUTUBE_API_KEY: '',
    GOOGLE_CLIENT_ID: '',
    SMTP_URL: '',
  });

  const { migrate } = await import('#src/db/migrate.js');
  await migrate();
  const { createApp } = await import('#src/app.js');
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));

  const { pool, one, query } = await import('#src/db/pool.js');
  const { outbox } = await import('#src/services/mailer.js');

  started = {
    port: server.address().port,
    one,
    query,
    outbox,
    async stop() {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
      await pool.end();
      await socket.stop();
      await db.close();
    },
  };
  return started;
}

/**
 * HTTP-клиент одного «браузера»: хранит cookie и последний CSRF-токен со страницы.
 * @param {string} host APP_HOST или SITE_HOST
 */
export function client(host = APP_HOST) {
  let cookie = '';
  let csrf = '';

  function request(method, path, { form, headers = {}, raw } = {}) {
    const body = form ? new URLSearchParams({ _csrf: csrf, ...form }).toString() : raw;
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: started.port,
          method,
          path,
          headers: {
            host,
            cookie,
            ...(csrf ? { 'x-csrf-token': csrf } : {}),
            ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
            ...(body ? { 'content-length': Buffer.byteLength(body) } : {}),
            ...headers,
          },
        },
        (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => (text += chunk));
          res.on('end', () => {
            for (const value of res.headers['set-cookie'] ?? []) cookie = value.split(';')[0];
            const token = text.match(/"X-CSRF-Token": "([^"]+)"/) ?? text.match(/name="_csrf" value="([^"]+)"/);
            if (token) csrf = token[1];
            resolve({ status: res.statusCode, headers: res.headers, text });
          });
        },
      );
      req.on('error', reject);
      if (body) req.write(body);
      req.end();
    });
  }

  return {
    get: (path, options) => request('GET', path, options),
    post: (path, form = {}, options = {}) => request('POST', path, { form, ...options }),
    delete: (path, options = {}) => request('DELETE', path, { form: {}, ...options }),
    request,
    setCsrf: (value) => (csrf = value),
    get csrf() {
      return csrf;
    },
    get cookie() {
      return cookie;
    },
  };
}

let counter = 0;

/** Зарегистрировать нового пользователя и вернуть вошедший клиент. */
export async function signUp({ name = 'Тестер', password = 'password123' } = {}) {
  const browser = client();
  const email = `user${Date.now()}${counter++}@test.dev`;
  await browser.get('/register');
  const res = await browser.post('/register', { name, email, password, terms: 'on' });
  if (res.status !== 303) throw new Error(`регистрация не прошла: ${res.status}`);
  await browser.get('/dashboard'); // получить свежий CSRF-токен новой сессии
  const { id } = await started.one('SELECT id FROM users WHERE email = $1', [email]);
  return { browser, email, password, id };
}

/** Сделать пользователя администратором. */
export const makeAdmin = (id) => started.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [id]);

/** Выдать Pro напрямую в базе. */
export const makePro = (id) =>
  started.query(
    `INSERT INTO subscriptions (user_id, status, current_period_end, provider) VALUES ($1, 'active', now() + interval '30 days', 'test')
     ON CONFLICT (user_id) DO UPDATE SET current_period_end = now() + interval '30 days'`,
    [id],
  );
