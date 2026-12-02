/**
 * Сборка Express-приложения.
 *
 * Один сервер обслуживает два адреса и выбирает набор маршрутов по имени хоста:
 *  • config.siteHost (signal.web)      → лендинг, тарифы, юридические страницы
 *  • config.appHost  (work.signal.web) → вход, кабинет, админка, оплата
 * Запуск сервера — в server.js.
 */
import express from 'express';
import session from 'express-session';
import connectPg from 'connect-pg-simple';
import compression from 'compression';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { join } from 'node:path';

import { config } from './config.js';
import { pool } from './db/pool.js';
import { AppError } from './lib/errors.js';
import { setupViews } from './lib/views.js';
import { loadUser } from './middleware/auth.js';
import { csrf } from './middleware/csrf.js';
import { errorHandler, notFound } from './middleware/errors.js';
import { requestContext } from './middleware/request.js';
import siteRoutes from './routes/site/index.js';
import workRoutes from './routes/work/index.js';

const root = join(import.meta.dirname, '..');

/** Общий потолок: 300 запросов в минуту с одного IP (статика не считается) — от сканеров и флуда. */
const globalLimiter = rateLimit({
  windowMs: 60_000,
  limit: config.isTest ? 10_000 : 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res, next) => next(new AppError('TOO_MANY_REQUESTS', 429)),
});
const PgStore = connectPg(session);

/** Заголовки безопасности. CSP разрешает только свои скрипты и картинки YouTube/Google. */
function security() {
  return helmet({
    contentSecurityPolicy: {
      directives: {
        'default-src': ["'self'"],
        'img-src': [
          "'self'",
          'data:',
          'https://i.ytimg.com',
          'https://yt3.ggpht.com',
          'https://*.googleusercontent.com',
        ],
        'style-src': ["'self'", "'unsafe-inline'"], // inline-стили нужны для высоты столбиков графиков
        'font-src': ["'self'"],
        'script-src': ["'self'"],
        'connect-src': ["'self'"],
        'frame-ancestors': ["'none'"],
        'form-action': ["'self'", config.siteUrl, config.appUrl, 'https://accounts.google.com'],
        'upgrade-insecure-requests': config.isProd ? [] : null,
      },
    },
    strictTransportSecurity: config.isProd ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    crossOriginEmbedderPolicy: false, // превью YouTube грузятся с чужого домена
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  });
}

/** Сессии в PostgreSQL. В продакшене cookie с префиксом __Host-: только https и только этот хост. */
function sessions() {
  return session({
    // disableTouch: не продлевать сессию в базе на каждом запросе — это лишний запрос к БД
    store: new PgStore({
      pool,
      tableName: 'sessions',
      disableTouch: true,
      pruneSessionInterval: config.isTest ? false : 3600,
    }),
    name: config.isProd ? '__Host-signal' : 'signal.sid',
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    rolling: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: config.isProd, path: '/', maxAge: 30 * 24 * 3600 * 1000 },
  });
}

/** Выбор набора маршрутов по хосту. Неизвестный хост получает 404 (защита от подмены Host). */
function byHost(req, res, next) {
  if (req.hostname === config.appHost) return workRoutes(req, res, next);
  if (req.hostname === config.siteHost) return siteRoutes(req, res, next);
  next(new AppError('NOT_FOUND', 404));
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (config.isProd) app.set('trust proxy', 1); // за nginx / Caddy

  app.use(requestContext);
  app.use(security());

  // Чужой Host (подмена заголовка, сканеры по IP) — 404 сразу, без сессий и базы
  app.use((req, res, next) =>
    [config.siteHost, config.appHost].includes(req.hostname) || req.path === '/health'
      ? next()
      : res.status(404).type('text/plain').send('Not found'),
  );

  // ── Статика (одинаковая на обоих адресах) ──
  // Сжатие ответов (HTML, CSS, JS, SVG) — в разы меньше трафика
  app.use(compression());
  const staticOptions = { maxAge: config.isProd ? '7d' : '10m', index: false };
  app.use('/assets/fonts', express.static(join(root, 'public/assets/fonts'), { maxAge: '365d', immutable: true }));
  app.use(express.static(join(root, 'public'), staticOptions));
  app.use('/vendor/htmx', express.static(join(root, 'node_modules/htmx.org/dist'), { maxAge: '30d' }));

  // ── Проверка живости для хостинга: отвечает на любом хосте ──
  app.get('/health', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  // ── Тело запроса и сессии ──
  // Вебхуки оплаты читают тело сами (сырым — для проверки подписи), поэтому их пропускаем
  const forms = express.urlencoded({ extended: false, limit: '100kb' });
  app.use((req, res, next) => (req.path.startsWith('/billing/webhook/') ? next() : forms(req, res, next)));
  app.use(sessions());
  app.use(globalLimiter);
  app.use(csrf);
  app.use(loadUser);

  // ── Шаблоны ──
  setupViews(app);
  app.use((req, res, next) => {
    res.locals.path = req.path;
    res.locals.area = req.hostname === config.appHost ? 'work' : 'site';
    next();
  });

  app.use(byHost);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
