/**
 * Маршруты инструмента (work.signal.web).
 *  • публичные: вход, регистрация, восстановление пароля, вебхуки оплаты
 *  • кабинет: только для вошедших
 *  • админка: только для роли admin
 */
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { requireAdmin, requireUser } from '#src/middleware/auth.js';

import admin from './admin.js';
import analytics from './analytics.js';
import auth from './auth.js';
import billing, { webhooks } from './billing.js';
import coach from './coach.js';
import competitors from './competitors.js';
import dashboard from './dashboard.js';
import goals from './goals.js';
import optimizer from './optimizer.js';
import projectRoutes from './projects.js';
import research from './research.js';
import settings from './settings.js';

/** Разделы кабинета: адрес → роутер. */
const CABINET = {
  '/dashboard': dashboard,
  '/research': research,
  '/competitors': competitors,
  '/optimizer': optimizer,
  '/coach': coach,
  '/analytics': analytics,
  '/goals': goals,
  '/projects': projectRoutes,
  '/settings': settings,
  '/billing': billing,
  '/admin': admin,
};

/** Данные для боковой панели уже пришли вместе с пользователем (users.findForRequest) — без лишних запросов. */
function cabinetLocals(req, res, next) {
  res.locals.projectCount = req.user.project_count;
  res.locals.announcement = req.user.announcement ? { text: req.user.announcement } : null;
  next();
}

/** Не больше 120 изменяющих запросов в минуту на пользователя — защита от скриптов и случайных циклов. */
const writeLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: (req) => req.method === 'GET',
  keyGenerator: (req) => req.user.id, // стоит после requireUser, пользователь всегда есть
});

const router = Router();

// Инструмент не индексируется поисковиками — для них есть лендинг
router.get('/robots.txt', (req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /\n'));
router.use((req, res, next) => {
  res.set('X-Robots-Tag', 'noindex, nofollow');
  next();
});

// ── Публичная часть ──
router.use('/billing/webhook', webhooks);
router.get('/', (req, res) => res.redirect(req.user ? '/dashboard' : '/login'));
router.use(auth);

// ── Кабинет ──
router.use(Object.keys(CABINET), requireUser, writeLimiter, cabinetLocals);
router.use('/admin', requireAdmin);
for (const [path, routes] of Object.entries(CABINET)) router.use(path, routes);

export default router;
