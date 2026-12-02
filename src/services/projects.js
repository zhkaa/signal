/**
 * Проекты — сохранённые результаты инструментов.
 *
 * Чтобы не принимать данные результата от браузера, сервер сам запоминает
 * каждый свежий результат в кэше на 2 часа и отдаёт в форму только его токен.
 * При сохранении проект собирается из кэша по токену.
 */
import { randomUUID } from 'node:crypto';
import { one, query, transaction } from '#src/db/pool.js';
import { AppError, UpgradeError } from '#src/lib/errors.js';
import { getPlan } from '#src/plans.js';
import * as cache from './cache.js';

export const TOOLS = {
  niches: 'Ниши',
  outliers: 'Аутлаеры',
  keywords: 'Ключевые слова',
  competitors: 'Конкуренты',
  optimizer: 'Оптимизатор',
};

const RESULT_TTL_MINUTES = 120;

/** Запомнить результат инструмента и вернуть токен для кнопки «Сохранить». */
export async function rememberResult(userId, tool, data) {
  const token = randomUUID();
  await cache.set(`result:${userId}:${token}`, { tool, data }, RESULT_TTL_MINUTES);
  return token;
}

export async function saveFromResult(user, token, title) {
  const result = await cache.get(`result:${user.id}:${token}`);
  if (!result) throw new AppError('RESULT_EXPIRED', 410);

  // Блокировка на пользователя: параллельные сохранения не обойдут лимит проектов
  return transaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`projects:${user.id}`]);
    const { rows } = await db.query('SELECT count(*)::int AS count FROM projects WHERE user_id = $1', [user.id]);
    if (rows[0].count >= getPlan(user.plan).limits.projects) throw new UpgradeError('PROJECT_LIMIT');

    const inserted = await db.query(
      'INSERT INTO projects (user_id, title, tool, data) VALUES ($1, $2, $3, $4) RETURNING id',
      [user.id, title, result.tool, JSON.stringify(result.data)],
    );
    return inserted.rows[0];
  });
}

export const list = (userId) =>
  query('SELECT id, title, tool, created_at FROM projects WHERE user_id = $1 ORDER BY created_at DESC', [userId]);

export const count = async (userId) =>
  (await one('SELECT count(*)::int AS count FROM projects WHERE user_id = $1', [userId])).count;

export async function find(userId, id) {
  const project = await one('SELECT id, title, tool, data, created_at FROM projects WHERE id = $1 AND user_id = $2', [
    id,
    userId,
  ]);
  if (!project) throw new AppError('NOT_FOUND', 404);
  return project;
}

export const remove = (userId, id) => query('DELETE FROM projects WHERE id = $1 AND user_id = $2', [id, userId]);

// ── Экспорт в CSV (Pro) ──────────────────────────────────────

const csvCell = (value) => {
  const text = Array.isArray(value) ? value.join(', ') : String(value ?? '');
  // Защита от CSV-инъекций (OWASP): ячейки, начинающиеся с = + - @ TAB CR, экранируем
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
};

/** Превращает данные проекта в таблицу: заголовки + строки. */
function toRows({ tool, data }) {
  switch (tool) {
    case 'niches':
      return [
        ['Тема', 'Медиана просмотров', 'Видео в выборке', 'Каналов'],
        ...data.items.map((i) => [i.title, i.medianViews, i.videos, i.channels]),
      ];
    case 'outliers':
      return [
        ['Видео', 'Канал', 'Просмотры', 'Подписчики', 'Множитель', 'Ссылка'],
        ...data.items.map((v) => [
          v.title,
          v.channelTitle,
          v.views,
          v.subscribers,
          v.score,
          `https://youtu.be/${v.id}`,
        ]),
      ];
    case 'keywords':
      return [
        ['Запрос', 'Оценка', 'Медиана просмотров'],
        [data.query, data.score, data.medianViews],
        ...data.related.map((k) => [k, '', '']),
      ];
    case 'competitors':
      return [
        ['Канал', 'Подписчики', 'Просмотры', 'Видео', 'Ссылка'],
        ...data.items.map((c) => [c.title, c.subscribers, c.views, c.videos, `https://youtube.com/channel/${c.id}`]),
      ];
    case 'optimizer':
      return [
        ['Поле', 'Значение'],
        ...data.titles.map((t, i) => [`Заголовок ${i + 1}`, t]),
        ['Описание', data.description],
        ['Теги', data.tags],
        ['Хэштеги', data.hashtags],
        ['Текст превью', data.thumbnailText],
      ];
    default:
      return [];
  }
}

export function toCsv(project) {
  // BOM в начале — чтобы Excel открыл кириллицу правильно
  return (
    '﻿' +
    toRows(project)
      .map((row) => row.map(csvCell).join(','))
      .join('\r\n')
  );
}
