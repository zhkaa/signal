/**
 * Конкуренты: похожие каналы по ключевым словам из заголовков вашего канала.
 * Free видит топ-3, Pro — топ-6 и подробный профиль каждого канала.
 */
import { Router } from 'express';
import { UpgradeError } from '#src/lib/errors.js';
import { getPlan } from '#src/plans.js';
import { rememberResult } from '#src/services/projects.js';
import { withUsage } from '#src/services/usage.js';
import { channelProfile, competitors } from '#src/services/youtube.js';

const router = Router();

router.get('/', (req, res) => res.render('work/competitors/index.njk'));

router.get('/list', async (req, res) => {
  if (!req.user.channel_id) return res.render('partials/no-channel.njk');

  // Подбор конкурентов тратит квоту YouTube — считаем его как исследование
  const data = await withUsage(req.user, 'research', () => competitors(req.user.channel_id));
  const limit = getPlan(req.user.plan).limits.competitors;
  const visible = { ...data, items: data.items.slice(0, limit) };

  res.render('work/competitors/_list.njk', {
    data: visible,
    hidden: data.items.length - visible.items.length,
    token: await rememberResult(req.user.id, 'competitors', visible),
  });
});

router.get('/:channelId', async (req, res) => {
  if (req.user.plan !== 'pro') throw new UpgradeError();
  res.render('work/competitors/_profile.njk', { channel: await channelProfile(req.params.channelId, 6) });
});

export default router;
