/**
 * Исследование: ниши, аутлаеры (Pro) и ключевые слова.
 * Каждый запуск списывает единицу дневного лимита «research».
 */
import { Router } from 'express';
import { z } from 'zod';
import { UpgradeError } from '#src/lib/errors.js';
import { parse } from '#src/lib/validate.js';
import { rememberResult } from '#src/services/projects.js';
import { withUsage } from '#src/services/usage.js';
import * as youtube from '#src/services/youtube.js';

const router = Router();

const TABS = [
  {
    id: 'niches',
    label: 'Ниши',
    icon: 'search',
    hint: 'Сравним 4 варианта темы по медиане просмотров реальных видео.',
  },
  {
    id: 'outliers',
    label: 'Аутлаеры',
    icon: 'sparkles',
    hint: 'Видео, которые набрали в разы больше просмотров, чем у канала подписчиков.',
    pro: true,
  },
  {
    id: 'keywords',
    label: 'Ключевые слова',
    icon: 'key-round',
    hint: 'Оценка запроса 0–100 и похожие подсказки YouTube.',
  },
];

const QuerySchema = z.object({ q: z.string().trim().min(2).max(100) });

router.get('/', (req, res) => {
  const current = TABS.find((tab) => tab.id === req.query.tab) ?? TABS[0];
  res.render('work/research/index.njk', { tabs: TABS, current, options: youtube.FILTER_OPTIONS });
});

/** Общий обработчик: проверка → лимит → поиск → запоминание результата → фрагмент. */
const run = (tool, search) => async (req, res) => {
  const { q } = parse(QuerySchema, req.body);
  const data = await withUsage(req.user, 'research', () => search(q, req.body));
  const token = await rememberResult(req.user.id, tool, data);
  res.render(`work/research/_${tool}.njk`, { data, token });
};

router.post(
  '/niches',
  run('niches', (q, body) => youtube.niches(q, body)),
);

router.post(
  '/outliers',
  (req, res, next) => (req.user.plan === 'pro' ? next() : next(new UpgradeError())),
  run('outliers', (q, body) => youtube.outliers(q, body)),
);

router.post(
  '/keywords',
  run('keywords', (q, body) => youtube.keywords(q, youtube.normalizeFilters(body).language)),
);

export default router;
