/**
 * Лента: канал, идеи дня, тренды и новости.
 * Страница открывается мгновенно, а тяжёлые блоки (YouTube, AI) подгружаются
 * отдельными htmx-запросами — ошибка одного блока не ломает остальные.
 */
import { Router } from 'express';
import { UpgradeError } from '#src/lib/errors.js';
import * as assistant from '#src/services/assistant.js';
import { userChannel } from '#src/services/channel.js';
import { withUsage } from '#src/services/usage.js';
import * as content from '#src/services/content.js';
import { TREND_REGIONS, trending } from '#src/services/youtube.js';

const router = Router();

router.get('/', async (req, res) => {
  res.render('work/dashboard/index.njk', { news: await content.latestNews(), regions: TREND_REGIONS });
});

router.get('/channel', async (req, res) => {
  res.render('work/dashboard/_channel.njk', { channel: await userChannel(req.user, 6) });
});

router.get('/trends', async (req, res) => {
  const region = TREND_REGIONS.includes(req.query.region) ? req.query.region : 'KZ';
  res.render('work/dashboard/_trends.njk', { trends: await trending(region) });
});

router.get('/ideas', async (req, res) => {
  res.render('work/dashboard/_ideas.njk', { ideas: await assistant.dailyIdeas(req.user) });
});

// Новые идеи в любой момент — функция Pro
router.post('/ideas', async (req, res) => {
  if (req.user.plan !== 'pro') throw new UpgradeError();
  const ideas = await withUsage(req.user, 'ai', () => assistant.dailyIdeas(req.user, { refresh: true }));
  res.render('work/dashboard/_ideas.njk', { ideas });
});

export default router;
