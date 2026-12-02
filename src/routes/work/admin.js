/**
 * Админ-панель: статистика, пользователи (роль, блокировка, Pro вручную),
 * настройки AI, новости ленты, объявления, обращения в поддержку и журнал действий.
 * Доступ проверяется в routes/work/index.js (requireAdmin). Каждое действие пишется в журнал.
 */
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '#src/lib/errors.js';
import { fields, parse } from '#src/lib/validate.js';
import * as audit from '#src/services/audit.js';
import * as billing from '#src/services/billing.js';
import * as content from '#src/services/content.js';
import * as settings from '#src/services/settings.js';
import * as support from '#src/services/support.js';
import * as users from '#src/services/users.js';

const router = Router();

const idParam = (req) => parse(fields.uuid, req.params.id);

/** Нельзя менять роль, блокировку и тариф самому себе — защита от случайной потери доступа. */
function notSelf(req) {
  const id = idParam(req);
  if (id === req.user.id) throw new AppError('FORBIDDEN', 403);
  return id;
}

/** Записать действие администратора в журнал. */
const log = (req, action, targetId, meta = {}) =>
  audit.record({ action: `admin.${action}`, actorId: req.user.id, targetType: 'user', targetId, meta, ip: req.ip });

/** Перерисовать строку пользователя после действия. */
const userRow = async (res, id) => res.render('work/admin/_user-row.njk', { u: await users.findById(id) });

router.get('/', async (req, res) => {
  const [stats, list, ai, news, announcements, messages, newMessages, events] = await Promise.all([
    users.stats(),
    users.list(),
    settings.get(),
    content.latestNews(20),
    content.announcements(),
    support.list(),
    support.countNew(),
    audit.latest(30),
  ]);
  res.render('work/admin/index.njk', {
    stats,
    users: list,
    ai: { provider: ai.ai_provider, model: ai.ai_model, hasKey: Boolean(ai.ai_key) },
    providers: settings.AI_PROVIDERS,
    news,
    announcements,
    messages,
    newMessages,
    events,
    topics: support.TOPICS,
  });
});

// ── Пользователи ──

router.get('/users', async (req, res) => {
  const q = String(req.query.q ?? '').slice(0, 100);
  res.render('work/admin/_users.njk', { users: await users.list(q) });
});

router.post('/users/:id/role', async (req, res) => {
  const id = notSelf(req);
  const role = parse(z.enum(['user', 'admin']), req.body.role);
  await users.setRole(id, role);
  await log(req, 'set_role', id, { role });
  await userRow(res, id);
});

router.post('/users/:id/block', async (req, res) => {
  const id = notSelf(req);
  const blocked = parse(fields.checkbox, req.body.blocked);
  await users.setBlocked(id, blocked);
  if (blocked) await users.revokeSessions(id); // заблокированный выходит со всех устройств сразу
  await log(req, blocked ? 'block' : 'unblock', id);
  await userRow(res, id);
});

router.post('/users/:id/grant', async (req, res) => {
  const id = notSelf(req);
  const days = parse(z.coerce.number().int().min(1).max(365), req.body.days);
  await billing.grant(id, days);
  await log(req, 'grant_pro', id, { days });
  await userRow(res, id);
});

router.post('/users/:id/revoke', async (req, res) => {
  const id = notSelf(req);
  await billing.revoke(id);
  await log(req, 'revoke_pro', id);
  await userRow(res, id);
});

// ── AI ──

const AiSchema = z.object({
  provider: z.enum(Object.keys(settings.AI_PROVIDERS)),
  model: z.string().trim().min(1).max(100),
  key: z.string().trim().max(500).default(''),
});

router.post('/ai', async (req, res) => {
  const input = parse(AiSchema, req.body);
  await settings.saveAi(input);
  await audit.record({
    action: 'admin.ai_settings',
    actorId: req.user.id,
    meta: { provider: input.provider, model: input.model, keyChanged: Boolean(input.key) },
    ip: req.ip,
  });
  res.render('partials/alert.njk', { message: 'Настройки AI сохранены.', tone: 'success' });
});

// ── Новости ──

const NewsSchema = z.object({
  title: z.string().trim().min(2).max(200),
  body: z.string().trim().min(2).max(2000),
  link: z.union([z.literal(''), z.url({ protocol: /^https?$/ }).max(500)]).default(''),
});

router.post('/news', async (req, res) => {
  await content.addNews(parse(NewsSchema, req.body));
  res.render('work/admin/_news.njk', { news: await content.latestNews(20) });
});

router.delete('/news/:id', async (req, res) => {
  await content.deleteNews(idParam(req));
  res.send('');
});

// ── Объявления ──

router.post('/announcements', async (req, res) => {
  await content.addAnnouncement(parse(z.string().trim().min(2).max(300), req.body.text));
  res.render('work/admin/_announcements.njk', { announcements: await content.announcements() });
});

router.post('/announcements/:id/toggle', async (req, res) => {
  await content.toggleAnnouncement(idParam(req));
  res.render('work/admin/_announcements.njk', { announcements: await content.announcements() });
});

router.delete('/announcements/:id', async (req, res) => {
  await content.deleteAnnouncement(idParam(req));
  res.send('');
});

// ── Обращения в поддержку ──

router.post('/support/:id/status', async (req, res) => {
  const id = idParam(req);
  const status = parse(z.enum(['new', 'answered', 'closed']), req.body.status);
  await support.setStatus(id, status);
  await audit.record({
    action: 'admin.support_status',
    actorId: req.user.id,
    targetType: 'support',
    targetId: id,
    meta: { status },
    ip: req.ip,
  });
  res.render('work/admin/_support.njk', { messages: await support.list(), topics: support.TOPICS });
});

export default router;
