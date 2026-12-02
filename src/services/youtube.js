/**
 * YouTube Data API v3: поиск ниш, аутлаеры, ключевые слова, тренды, каналы.
 * Все ответы API кэшируются в базе на 15 минут — это экономит квоту.
 */
import { config } from '#src/config.js';
import { AppError } from '#src/lib/errors.js';
import * as cache from './cache.js';
import { suggestionsMock, youtubeMock } from './demo/youtube-mock.js';

const API = 'https://www.googleapis.com/youtube/v3';
const CACHE_MINUTES = 15;

// ── Низкоуровневый запрос ─────────────────────────────────────

async function api(path, params) {
  if (config.demoData) return youtubeMock(path, params); // демо-данные без ключа (см. demo/youtube-mock.js)
  if (!config.youtubeKey) throw new AppError('YOUTUBE_UNAVAILABLE', 503);

  const search = new URLSearchParams(params);
  return cache.remember(`yt:${path}?${search}`, CACHE_MINUTES, async () => {
    search.set('key', config.youtubeKey);
    const response = await fetch(`${API}/${path}?${search}`, { signal: AbortSignal.timeout(12_000) });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      const quota = body.error?.errors?.some((e) => ['quotaExceeded', 'dailyLimitExceeded'].includes(e.reason));
      throw new AppError(quota ? 'YOUTUBE_QUOTA' : 'YOUTUBE_FAILED', 502);
    }
    return response.json();
  });
}

// ── Приведение ответов API к простым объектам ─────────────────

const thumbnail = (snippet) => snippet.thumbnails?.medium?.url || snippet.thumbnails?.default?.url || '';

const toChannel = (c) => ({
  id: c.id,
  title: c.snippet.title,
  handle: c.snippet.customUrl || c.id,
  avatar: thumbnail(c.snippet),
  language: c.snippet.defaultLanguage?.slice(0, 2) ?? null,
  subscribers: c.statistics.hiddenSubscriberCount ? null : Number(c.statistics.subscriberCount || 0),
  views: Number(c.statistics.viewCount || 0),
  videos: Number(c.statistics.videoCount || 0),
});

const toVideo = (v) => ({
  id: v.id,
  title: v.snippet.title,
  channelId: v.snippet.channelId,
  channelTitle: v.snippet.channelTitle,
  thumbnail: thumbnail(v.snippet),
  publishedAt: v.snippet.publishedAt,
  views: Number(v.statistics?.viewCount || 0),
  likes: v.statistics?.likeCount == null ? null : Number(v.statistics.likeCount),
  categoryId: v.snippet.categoryId ?? null,
  tags: v.snippet.tags ?? [],
});

export function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const byViews = (a, b) => b.views - a.views;

async function videosByIds(ids) {
  if (!ids.length) return [];
  const data = await api('videos', { part: 'snippet,statistics', id: ids.join(',') });
  return data.items.map(toVideo);
}

async function channelsByIds(ids) {
  const unique = [...new Set(ids)].slice(0, 50);
  if (!unique.length) return [];
  const data = await api('channels', { part: 'snippet,statistics', id: unique.join(',') });
  return data.items.map(toChannel);
}

// ── Фильтры поиска ────────────────────────────────────────────

export const FILTER_OPTIONS = {
  language: [
    ['ru', 'Русский'],
    ['en', 'Английский'],
    ['kk', 'Казахский'],
  ],
  days: [
    ['7', 'За неделю'],
    ['30', 'За месяц'],
    ['90', 'За 3 месяца'],
    ['365', 'За год'],
  ],
  duration: [
    ['any', 'Любая длина'],
    ['short', 'Shorts (до 4 мин)'],
    ['medium', '4–20 минут'],
    ['long', 'Больше 20 минут'],
  ],
  region: [
    ['', 'Все страны'],
    ['KZ', 'Казахстан'],
    ['RU', 'Россия'],
    ['US', 'США'],
    ['GB', 'Великобритания'],
    ['DE', 'Германия'],
    ['TR', 'Турция'],
  ],
  channelSize: [
    ['', 'Любой канал'],
    ['small', 'До 10 тыс. подписчиков'],
    ['medium', '10–100 тыс.'],
    ['large', 'Больше 100 тыс.'],
  ],
};

const DEFAULT_FILTERS = { language: 'ru', days: '30', duration: 'any', region: '', channelSize: '' };

/** Оставляет только допустимые значения фильтров, остальное — по умолчанию. */
export function normalizeFilters(input = {}) {
  return Object.fromEntries(
    Object.entries(DEFAULT_FILTERS).map(([key, fallback]) => {
      const allowed = FILTER_OPTIONS[key].map(([value]) => value);
      return [key, allowed.includes(input[key]) ? input[key] : fallback];
    }),
  );
}

const fitsChannelSize = (subscribers, size) => {
  if (subscribers == null) return false;
  if (size === 'small') return subscribers < 10_000;
  if (size === 'medium') return subscribers >= 10_000 && subscribers < 100_000;
  return subscribers >= 100_000;
};

/** Выборка видео по запросу с учётом фильтров. */
async function sample(q, filters, { limit = 8, minViews = 0, order = 'relevance' } = {}) {
  const f = normalizeFilters(filters);
  const publishedAfter = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 - Number(f.days) * 86_400_000);

  const found = await api('search', {
    part: 'snippet',
    type: 'video',
    q,
    order,
    maxResults: String(minViews || f.channelSize ? 25 : limit),
    publishedAfter: publishedAfter.toISOString(),
    relevanceLanguage: f.language,
    videoDuration: f.duration,
    ...(f.region ? { regionCode: f.region } : {}),
  });

  let videos = (await videosByIds(found.items.map((item) => item.id.videoId).filter(Boolean))).filter(
    (video) => video.views >= minViews,
  );

  if (f.channelSize && videos.length) {
    const channels = await channelsByIds(videos.map((video) => video.channelId));
    const allowed = new Set(channels.filter((c) => fitsChannelSize(c.subscribers, f.channelSize)).map((c) => c.id));
    videos = videos.filter((video) => allowed.has(video.channelId));
  }
  return videos.slice(0, limit);
}

// ── Исследование: ниши ────────────────────────────────────────

const NICHE_SUFFIXES = {
  ru: ['', 'для начинающих', 'урок', 'обзор'],
  en: ['', 'for beginners', 'tutorial', 'review'],
  kk: ['', 'жаңадан бастаушыларға', 'сабақ', 'шолу'],
};

/** Сравнивает 4 варианта темы по медиане просмотров реальной выборки видео. */
export async function niches(q, filters) {
  const f = normalizeFilters(filters);
  const results = await Promise.allSettled(
    NICHE_SUFFIXES[f.language].map(async (suffix) => {
      const title = `${q} ${suffix}`.trim();
      const videos = await sample(title, f);
      return {
        title,
        videos: videos.length,
        channels: new Set(videos.map((video) => video.channelId)).size,
        medianViews: Math.round(median(videos.map((video) => video.views))),
        examples: [...videos].sort(byViews).slice(0, 3),
      };
    }),
  );

  const ok = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  if (!ok.length) throw results[0].reason;

  return {
    query: q,
    filters: f,
    items: ok.filter((item) => item.videos).sort((a, b) => b.medianViews - a.medianViews),
    partial: ok.length !== results.length,
    updatedAt: new Date().toISOString(),
  };
}

// ── Исследование: аутлаеры (Pro) ──────────────────────────────

/** Видео, которые набрали в разы больше просмотров, чем у канала подписчиков. */
export async function outliers(q, filters) {
  const videos = await sample(q, filters, { limit: 25, minViews: 1000 });
  const channels = new Map((await channelsByIds(videos.map((v) => v.channelId))).map((c) => [c.id, c]));

  const items = videos
    .map((video) => {
      const subscribers = channels.get(video.channelId)?.subscribers ?? null;
      const score = subscribers == null ? null : Math.round((video.views / Math.max(subscribers, 100)) * 10) / 10;
      return { ...video, subscribers, score };
    })
    .filter((video) => video.score != null)
    .sort((a, b) => b.score - a.score);

  return { query: q, filters: normalizeFilters(filters), items, updatedAt: new Date().toISOString() };
}

// ── Исследование: ключевые слова ──────────────────────────────

async function suggestions(q, lang) {
  if (config.demoData) return suggestionsMock(q);
  const url = new URL('https://suggestqueries.google.com/complete/search');
  url.search = new URLSearchParams({ client: 'firefox', ds: 'yt', hl: lang, q });
  const response = await fetch(url, { signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new AppError('REQUEST_FAILED', 502);
  const [, list] = JSON.parse(new TextDecoder('utf-8').decode(await response.arrayBuffer()));
  return list.filter((item) => item.toLowerCase() !== q.toLowerCase()).slice(0, 12);
}

/**
 * Оценка запроса 0–100: спрос (медиана просмотров, до 60 баллов)
 * плюс 40 баллов минус доля крупных каналов в выдаче.
 */
async function keywordScore(q, lang) {
  const videos = await sample(q, { language: lang, days: '365' }, { limit: 15 });
  const medianViews = median(videos.map((v) => v.views));
  const channels = await channelsByIds(videos.map((v) => v.channelId));
  const bigChannels = channels.filter((c) => (c.subscribers ?? 0) >= 100_000).length;

  const demand = Math.min(60, Math.log10(medianViews + 1) * 10);
  const competition = channels.length ? (bigChannels / channels.length) * 40 : 0;

  return {
    medianViews: Math.round(medianViews),
    sample: videos.length,
    bigChannels,
    score: Math.max(0, Math.min(100, Math.round(demand + 40 - competition))),
    examples: [...videos].sort(byViews).slice(0, 3),
  };
}

export async function keywords(q, lang) {
  const [related, main] = await Promise.all([suggestions(q, lang), keywordScore(q, lang)]);
  return { query: q, lang, related, ...main, updatedAt: new Date().toISOString() };
}

// ── Тренды ────────────────────────────────────────────────────

export const TREND_REGIONS = ['KZ', 'RU', 'US', 'GB', 'DE', 'TR'];

export async function trending(region = 'KZ') {
  const [chart, categories] = await Promise.all([
    api('videos', { part: 'snippet,statistics', chart: 'mostPopular', regionCode: region, maxResults: '50' }),
    api('videoCategories', { part: 'snippet', regionCode: region, hl: 'ru' }),
  ]);
  const categoryNames = new Map(categories.items.map((c) => [c.id, c.snippet.title]));
  const videos = chart.items.map(toVideo);

  // Самые частые теги среди видео в тренде
  const tagCount = new Map();
  for (const video of videos) {
    for (const tag of new Set(video.tags.map((t) => t.toLowerCase()))) tagCount.set(tag, (tagCount.get(tag) ?? 0) + 1);
  }

  // Категории, которых больше всего в тренде
  const categoryCount = new Map();
  for (const video of videos) {
    const name = categoryNames.get(video.categoryId);
    if (name) categoryCount.set(name, (categoryCount.get(name) ?? 0) + 1);
  }

  return {
    region,
    videos: videos.slice(0, 8),
    categories: [...categoryCount].sort((a, b) => b[1] - a[1]).slice(0, 5),
    tags: [...tagCount]
      .filter(([, count]) => count > 1)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([tag]) => tag),
  };
}

// ── Каналы ────────────────────────────────────────────────────

/** Ссылка, @handle или UC-id → параметры запроса channels. */
export function channelReference(value) {
  let ref = String(value ?? '').trim();

  if (/^https?:\/\//.test(ref)) {
    try {
      const url = new URL(ref);
      const parts = url.pathname.split('/').filter(Boolean);
      ref = /(^|\.)youtube\.com$/.test(url.hostname) ? (parts[0] === 'channel' ? parts[1] : parts[0]) || '' : '';
    } catch {
      ref = '';
    }
  }

  if (/^UC[\w-]{22}$/.test(ref)) return { id: ref };
  if (/^@[\p{L}\p{N}_.-]{3,30}$/u.test(ref)) return { forHandle: ref };
  throw new AppError('CHANNEL_REFERENCE');
}

/** Профиль канала + последние видео с относительными просмотрами (×медиана). */
export async function channelProfile(reference, count = 12) {
  const data = await api('channels', { part: 'snippet,statistics,contentDetails', ...channelReference(reference) });
  const raw = data.items?.[0];
  if (!raw) throw new AppError('CHANNEL_NOT_FOUND', 404);

  const uploads = raw.contentDetails?.relatedPlaylists?.uploads;
  let videos = [];
  if (uploads) {
    const list = await api('playlistItems', { part: 'contentDetails', playlistId: uploads, maxResults: String(count) });
    videos = await videosByIds(list.items.map((item) => item.contentDetails.videoId));
  }

  const medianViews = Math.round(median(videos.map((v) => v.views)));
  return {
    ...toChannel(raw),
    medianViews,
    recentVideos: videos.map((video) => ({
      ...video,
      relative: medianViews ? Math.round((video.views / medianViews) * 10) / 10 : null,
    })),
  };
}

const STOP_WORDS = new Set(
  'this that with from your have video videos youtube about как это для что или про все the and you our are www https shorts'.split(
    ' ',
  ),
);

/** Похожие каналы: ищем видео по самым частым словам из заголовков канала. */
export async function competitors(channelId) {
  const own = await channelProfile(channelId);

  const frequency = new Map();
  for (const video of own.recentVideos) {
    for (const word of new Set(video.title.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])) {
      if (!STOP_WORDS.has(word)) frequency.set(word, (frequency.get(word) ?? 0) + 1);
    }
  }
  const keywords = [...frequency]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([word]) => word);
  if (!keywords.length) return { keywords, items: [] };

  const videos = await sample(
    keywords.slice(0, 2).join(' '),
    { language: own.language ?? 'ru', days: '90' },
    { limit: 25 },
  );

  const candidates = new Map();
  for (const video of videos) {
    if (video.channelId === own.id) continue;
    const entry = candidates.get(video.channelId) ?? { videos: [], terms: new Set() };
    entry.videos.push(video);
    for (const keyword of keywords) if (video.title.toLowerCase().includes(keyword)) entry.terms.add(keyword);
    candidates.set(video.channelId, entry);
  }

  const items = (await channelsByIds([...candidates.keys()]))
    .map((channel) => {
      const entry = candidates.get(channel.id);
      return { ...channel, terms: [...entry.terms], matches: entry.videos.length, examples: entry.videos.slice(0, 2) };
    })
    .filter((channel) => channel.terms.length)
    .sort((a, b) => b.terms.length - a.terms.length || b.matches - a.matches)
    .slice(0, 6);

  return { keywords, items, updatedAt: new Date().toISOString() };
}
