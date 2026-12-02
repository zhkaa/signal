/**
 * Статистика канала: показатели, просмотры последних видео,
 * лучшее время публикации (Pro).
 */
import { Router } from 'express';
import { bestTime, userChannel } from '#src/services/channel.js';

const router = Router();

const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

router.get('/', (req, res) => res.render('work/analytics/index.njk'));

router.get('/data', async (req, res) => {
  const channel = await userChannel(req.user, 30);
  if (!channel) return res.render('partials/no-channel.njk');

  res.render('work/analytics/_data.njk', {
    channel,
    chart: [...channel.recentVideos].reverse(),
    heatmap: req.user.plan === 'pro' ? bestTime(channel.recentVideos) : null,
    weekdays: WEEKDAYS,
  });
});

export default router;
