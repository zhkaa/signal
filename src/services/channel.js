/**
 * Канал пользователя: профиль из YouTube + ежедневный снимок статистики,
 * из которых строится история роста на странице «Цели».
 */
import { query } from '#src/db/pool.js';
import { AppError } from '#src/lib/errors.js';
import { channelProfile } from './youtube.js';

/** Профиль подключённого канала (или null) и снимок статистики за сегодня. */
export async function userChannel(user, count = 12) {
  if (!user.channel_id) return null;
  const profile = await channelProfile(user.channel_id, count);

  await query(
    `INSERT INTO channel_snapshots (user_id, channel_id, day, subscribers, views, videos)
          VALUES ($1, $2, current_date, $3, $4, $5)
     ON CONFLICT (user_id, channel_id, day)
       DO UPDATE SET subscribers = EXCLUDED.subscribers, views = EXCLUDED.views, videos = EXCLUDED.videos`,
    [user.id, profile.id, profile.subscribers, profile.views, profile.videos],
  );
  return profile;
}

/** То же, что userChannel, но канал обязателен. */
export async function requireChannel(user, count) {
  const channel = await userChannel(user, count);
  if (!channel) throw new AppError('CHANNEL_REQUIRED');
  return channel;
}

export const history = (userId, channelId, days = 90) =>
  query(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, subscribers, views, videos
       FROM channel_snapshots
      WHERE user_id = $1 AND channel_id = $2 AND day > current_date - $3::int
      ORDER BY day`,
    [userId, channelId, days],
  );

/** Следующая «круглая» цель: 100 → 250 → 500 → 1 000 → 2 500 … */
export function nextMilestone(value) {
  let previous = 0;
  for (let base = 100; ; base *= 10) {
    for (const step of [1, 2.5, 5]) {
      const target = base * step;
      if (target > value) return { from: previous, to: target };
      previous = target;
    }
  }
}

/**
 * Лучшее время публикации: средние просмотры по дню недели × 3-часовому окну
 * (время Алматы). Возвращает матрицу 7×8 и лучшую ячейку.
 */
export function bestTime(videos) {
  const cells = Array.from({ length: 7 }, () => Array.from({ length: 8 }, () => []));
  for (const video of videos) {
    const local = new Date(new Date(video.publishedAt).toLocaleString('en-US', { timeZone: 'Asia/Almaty' }));
    cells[(local.getDay() + 6) % 7][Math.floor(local.getHours() / 3)].push(video.views);
  }

  const average = cells.map((row) =>
    row.map((list) => (list.length ? list.reduce((a, b) => a + b) / list.length : null)),
  );
  const max = Math.max(1, ...average.flat().filter((value) => value != null));

  let best = null;
  average.forEach((row, day) =>
    row.forEach((value, slot) => {
      if (value != null && (!best || value > best.value)) best = { day, slot, value };
    }),
  );

  return {
    grid: average.map((row) => row.map((value) => (value == null ? null : { value, share: value / max }))),
    best,
  };
}
