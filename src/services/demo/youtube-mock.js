/**
 * Демо-режим YouTube (DEMO_DATA=true, только для разработки и тестов).
 * Отвечает так же, как YouTube Data API v3, но выдуманными стабильными данными:
 * один и тот же запрос всегда даёт один и тот же ответ. Так весь интерфейс можно
 * проверить без ключа и без расхода квоты.
 */
import { createHash } from 'node:crypto';

/** Детерминированный генератор чисел от строки. */
function random(seed) {
  let state = createHash('sha256').update(seed).digest().readUInt32LE(0) || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4_294_967_296;
  };
}

const pick = (rand, list) => list[Math.floor(rand() * list.length)];
const id = (prefix, seed, length) =>
  prefix +
  createHash('sha256')
    .update(seed)
    .digest('base64url')
    .replace(/[^A-Za-z0-9]/g, 'x')
    .slice(0, length);

// ── Демо-каналы ───────────────────────────────────────────────
const CHANNEL_NAMES = [
  'Монтаж за минуту',
  'CapCut Pro',
  'Блог Айгерим',
  'Кухня без правил',
  'Финансы просто',
  'Minecraft Лаборатория',
  'English с нуля',
  'Тренировки дома',
  'Техно обзор KZ',
  'Нейросети на практике',
  'Путешествия на бюджете',
  'Shorts Factory',
  'Аналитика для авторов',
  'Влог Даниала',
  'Уютная кухня',
  'Продуктивность 2.0',
];

const CHANNELS = CHANNEL_NAMES.map((title, index) => {
  const rand = random(`channel:${title}`);
  const subscribers = Math.round(10 ** (2.6 + rand() * 3.6));
  return {
    id: id('UC', `channel:${title}`, 22),
    title,
    handle: `@${
      title
        .toLowerCase()
        .replace(/[^a-zа-я0-9]+/gi, '')
        .slice(0, 20) || 'channel' + index
    }`,
    subscribers,
    views: Math.round(subscribers * (60 + rand() * 400)),
    videos: Math.round(20 + rand() * 400),
    color: index,
  };
});

/** Демо-канал по умолчанию — «канал пользователя» в демо-данных. */
export const DEMO_CHANNEL_ID = CHANNELS[0].id;

const thumbnail = (seed) => `/assets/demo/thumb-${Math.floor(random(seed)() * 8) + 1}.svg`;
const avatar = (channel) => `/assets/demo/avatar-${(channel.color % 8) + 1}.svg`;

const TOPIC_TEMPLATES = [
  (q) => `${q}: полный гайд для начинающих`,
  (q) => `Я попробовал ${q} 30 дней — вот что вышло`,
  (q) => `5 ошибок в теме «${q}»`,
  (q) => `${q} за 10 минут`,
  (q) => `Честный обзор: ${q}`,
  (q) => `${q} — что изменилось в 2026`,
  (q) => `Как я начал ${q} с нуля`,
  (q) => `${q}: секреты, о которых молчат`,
];

/** Видео: всегда одинаковое для одного id. */
function video(videoId, query = 'монтаж видео') {
  const rand = random(`video:${videoId}`);
  const channel = pick(rand, CHANNELS);
  const days = Math.floor(rand() * 120);
  const viral = rand() > 0.85 ? 8 + rand() * 30 : 0.2 + rand() * 2;
  return {
    id: videoId,
    snippet: {
      title: pick(rand, TOPIC_TEMPLATES)(query),
      channelId: channel.id,
      channelTitle: channel.title,
      publishedAt: new Date(Date.now() - days * 86_400_000 - Math.floor(rand() * 86_400_000)).toISOString(),
      thumbnails: { medium: { url: thumbnail(videoId) } },
      categoryId: pick(rand, ['22', '24', '26', '27', '28', '20']),
      tags: [
        query,
        ...pick(rand, [
          ['гайд', 'обзор'],
          ['shorts', 'тренды'],
          ['урок', 'для начинающих'],
        ]),
      ],
    },
    statistics: {
      viewCount: String(Math.round(Math.max(120, channel.subscribers * viral))),
      likeCount: String(Math.round(channel.subscribers * viral * 0.04)),
      commentCount: String(Math.round(channel.subscribers * viral * 0.004)),
    },
  };
}

// Запрос, по которому видео было найдено, — чтобы заголовки совпадали с темой поиска
const videoQueries = new Map();

const channelResource = (c) => ({
  id: c.id,
  snippet: {
    title: c.title,
    customUrl: c.handle,
    defaultLanguage: 'ru',
    publishedAt: '2021-03-01T10:00:00Z',
    thumbnails: { medium: { url: avatar(c) } },
  },
  statistics: { subscriberCount: String(c.subscribers), viewCount: String(c.views), videoCount: String(c.videos) },
  contentDetails: { relatedPlaylists: { uploads: `UU${c.id.slice(2)}` } },
});

const CATEGORIES = [
  ['20', 'Видеоигры'],
  ['22', 'Люди и блоги'],
  ['24', 'Развлечения'],
  ['26', 'Хобби и стиль'],
  ['27', 'Образование'],
  ['28', 'Наука и техника'],
];

/** Ответ в формате YouTube Data API v3 для пути и параметров запроса. */
export function youtubeMock(path, params) {
  switch (path) {
    case 'search': {
      const query = params.q ?? '';
      const count = Number(params.maxResults ?? 8);
      const items = Array.from({ length: count }, (_, index) => {
        const videoId = id('', `search:${query}:${params.order}:${params.publishedAfter?.slice(0, 10)}:${index}`, 11);
        videoQueries.set(videoId, query.split(' ').slice(0, 4).join(' '));
        return { id: { videoId } };
      });
      return { items };
    }
    case 'videos': {
      if (params.chart === 'mostPopular') {
        const items = Array.from({ length: 50 }, (_, index) =>
          video(
            id('', `trend:${params.regionCode}:${index}`, 11),
            pick(random(`t${index}`), ['новости', 'игры', 'музыка', 'юмор', 'спорт']),
          ),
        );
        return { items };
      }
      return { items: params.id.split(',').map((videoId) => video(videoId, videoQueries.get(videoId))) };
    }
    case 'channels': {
      if (params.forHandle) {
        const channel = CHANNELS.find((c) => c.handle.toLowerCase() === params.forHandle.toLowerCase());
        return { items: channel ? [channelResource(channel)] : [] };
      }
      const ids = new Set(params.id.split(','));
      const known = CHANNELS.filter((c) => ids.has(c.id));
      // Незнакомый UC-id — тоже канал, чтобы можно было подключить любой
      const unknown = [...ids]
        .filter((channelId) => !known.some((c) => c.id === channelId))
        .map((channelId) => ({ ...CHANNELS[1], id: channelId, title: 'Демо-канал', color: 3 }));
      return { items: [...known, ...unknown].map(channelResource) };
    }
    case 'playlistItems': {
      const channelId = `UC${params.playlistId.slice(2)}`;
      const channel = CHANNELS.find((c) => c.id === channelId) ?? CHANNELS[0];
      const items = Array.from({ length: Number(params.maxResults ?? 12) }, (_, index) => {
        const videoId = id('', `upload:${channelId}:${index}`, 11);
        videoQueries.set(
          videoId,
          pick(random(videoId), ['монтаж', 'CapCut', 'Shorts', 'цветокоррекция', 'звук в видео']),
        );
        return { contentDetails: { videoId }, channel };
      });
      return { items };
    }
    case 'videoCategories':
      return { items: CATEGORIES.map(([categoryId, title]) => ({ id: categoryId, snippet: { title } })) };
    default:
      return { items: [] };
  }
}

/** Демо-подсказки поиска YouTube. */
export function suggestionsMock(q) {
  return [
    'для начинающих',
    'на телефоне',
    '2026',
    'бесплатно',
    'с нуля',
    'обзор',
    'урок',
    'shorts',
    'идеи',
    'ошибки',
  ].map((tail) => `${q} ${tail}`);
}
