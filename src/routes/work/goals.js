/**
 * Цели: следующая круглая цель по подписчикам и просмотрам,
 * прогресс к монетизации и история роста по ежедневным снимкам.
 */
import { Router } from 'express';
import * as channels from '#src/services/channel.js';

const router = Router();

const MILESTONES = [100, 500, 1_000, 5_000, 10_000, 50_000, 100_000, 500_000, 1_000_000];
const MONETIZATION_SUBSCRIBERS = 1_000;

router.get('/', (req, res) => res.render('work/goals/index.njk'));

router.get('/data', async (req, res) => {
  const channel = await channels.userChannel(req.user, 6);
  if (!channel) return res.render('partials/no-channel.njk');

  const subscribers = channel.subscribers ?? 0;
  res.render('work/goals/_data.njk', {
    channel,
    goals: [
      { label: 'Подписчики', value: subscribers, ...channels.nextMilestone(subscribers) },
      { label: 'Просмотры', value: channel.views, ...channels.nextMilestone(channel.views) },
    ],
    milestones: MILESTONES.map((target) => ({ target, done: subscribers >= target, left: target - subscribers })),
    monetization: { value: subscribers, target: MONETIZATION_SUBSCRIBERS },
    history: (await channels.history(req.user.id, channel.id)).slice(-30),
  });
});

export default router;
