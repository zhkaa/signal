/**
 * Тестовые данные для проверки всех экранов. Только для разработки:
 * в продакшене скрипт отказывается работать.
 *
 * Запуск: npm run db:seed:demo   (повторный запуск пересоздаёт демо-аккаунты)
 *
 * Аккаунты (пароль у всех — demo12345):
 *   admin@signal.local    администратор, Pro
 *   pro@signal.local      Pro, автопродление включено, канал подключён
 *   canceled@signal.local Pro до конца периода, автопродление выключено
 *   free@signal.local     Free, лимиты почти исчерпаны
 *   new@signal.local      Free, только что зарегистрирован, почта не подтверждена
 *   blocked@signal.local  заблокирован
 */
import { config } from '#src/config.js';
import { pool, transaction } from '#src/db/pool.js';
import { hashPassword } from '#src/lib/password.js';
import { DEMO_CHANNEL_ID } from '#src/services/demo/youtube-mock.js';

if (config.isProd) {
  console.error('✖ Демо-данные нельзя загружать в продакшене.');
  process.exit(1);
}

const PASSWORD = 'demo12345';
const DAY = 86_400_000;

const ACCOUNTS = [
  { email: 'admin@signal.local', name: 'Админ', role: 'admin', plan: 'active', channel: true },
  { email: 'pro@signal.local', name: 'Айгерим', plan: 'active', channel: true },
  { email: 'canceled@signal.local', name: 'Даниал', plan: 'canceled', channel: true },
  { email: 'free@signal.local', name: 'Алина', channel: true, usage: { research: 9, ai: 3, coach: 4 } },
  { email: 'new@signal.local', name: 'Тимур', fresh: true },
  { email: 'blocked@signal.local', name: 'Нарушитель', blocked: true },
];

const niches = (query) => ({
  query,
  filters: { language: 'ru', days: '30', duration: 'any', region: '', channelSize: '' },
  partial: false,
  updatedAt: new Date().toISOString(),
  items: [
    { title: `${query} урок`, videos: 8, channels: 7, medianViews: 15_300, examples: [] },
    { title: `${query} для начинающих`, videos: 8, channels: 6, medianViews: 9_800, examples: [] },
    { title: query, videos: 8, channels: 8, medianViews: 7_100, examples: [] },
    { title: `${query} обзор`, videos: 7, channels: 7, medianViews: 3_400, examples: [] },
  ],
});

const optimizer = {
  topic: 'Как смонтировать Shorts на телефоне в CapCut за 10 минут',
  audience: 'Начинающие авторы',
  format: 'shorts',
  language: 'ru',
  titles: ['Shorts в CapCut за 10 минут', 'Монтаж на телефоне: весь процесс', '3 ошибки новичков в CapCut'],
  description: 'Показываю весь монтаж Shorts на телефоне: нарезка, субтитры, музыка.',
  tags: ['capcut', 'монтаж', 'shorts'],
  hashtags: ['#shorts', '#capcut', '#монтаж'],
  thumbnailText: 'ЗА 10 МИНУТ',
  checklist: ['Результат в первые 3 секунды', 'Субтитры проверены'],
};

const passwordHash = await hashPassword(PASSWORD);

await transaction(async (db) => {
  const emails = ACCOUNTS.map((a) => a.email);
  // Пересоздаём демо-аккаунты с нуля (всё их связанное удалится каскадом)
  await db.query(`DELETE FROM users WHERE email = ANY($1)`, [emails]);

  for (const account of ACCOUNTS) {
    const created = new Date(Date.now() - (account.fresh ? 0 : 90) * DAY);
    const { rows } = await db.query(
      `INSERT INTO users (email, name, password_hash, role, is_blocked, channel_id,
                          email_verified_at, terms_accepted_at, last_login_at, created_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $8)
         RETURNING id`,
      [
        account.email,
        account.name,
        passwordHash,
        account.role ?? 'user',
        Boolean(account.blocked),
        account.channel ? DEMO_CHANNEL_ID : null,
        account.fresh ? null : created,
        created,
        new Date(),
      ],
    );
    const userId = rows[0].id;

    // Подписка и платежи
    if (account.plan) {
      await db.query(
        `INSERT INTO subscriptions (user_id, status, current_period_end, provider, provider_ref)
              VALUES ($1, $2, now() + interval '18 days', 'test', 'test_demo')`,
        [userId, account.plan],
      );
      for (let month = 0; month < 3; month++) {
        const paidAt = new Date(Date.now() - (12 + month * 30) * DAY);
        await db.query(
          `INSERT INTO payments (user_id, plan, amount_cents, status, provider, provider_ref, created_at, paid_at)
                VALUES ($1, 'pro', 2499, 'paid', 'test', $2, $3, $3)`,
          [userId, `demo_${userId}_${month}`, paidAt],
        );
      }
      await db.query(
        `INSERT INTO payments (user_id, plan, amount_cents, status, provider, provider_ref, failure_reason, created_at)
              VALUES ($1, 'pro', 2499, 'failed', 'test', $2, 'Недостаточно средств', now() - interval '100 days')`,
        [userId, `demo_${userId}_failed`],
      );
    }

    // Лимиты, израсходованные сегодня
    for (const [feature, count] of Object.entries(account.usage ?? {})) {
      await db.query(
        `INSERT INTO usage_counters (user_id, day, feature, count) VALUES ($1, (now() AT TIME ZONE 'utc')::date, $2, $3)`,
        [userId, feature, count],
      );
    }

    if (!account.channel || account.blocked) continue;

    // Проекты по каждому инструменту
    const projectRows = [
      ['Ниши: монтаж видео', 'niches', niches('монтаж видео')],
      ['Ниши: CapCut', 'niches', niches('capcut')],
      ['Оптимизация: Shorts в CapCut', 'optimizer', optimizer],
      [
        'Ключевое слово: монтаж на телефоне',
        'keywords',
        {
          query: 'монтаж на телефоне',
          lang: 'ru',
          related: ['монтаж на телефоне capcut', 'монтаж на телефоне для начинающих'],
          medianViews: 8_800,
          sample: 15,
          bigChannels: 3,
          score: 72,
          examples: [],
          updatedAt: new Date().toISOString(),
        },
      ],
    ];
    for (const [index, [title, tool, data]] of projectRows.entries()) {
      await db.query(
        `INSERT INTO projects (user_id, title, tool, data, created_at) VALUES ($1, $2, $3, $4, now() - make_interval(days => $5))`,
        [userId, title, tool, JSON.stringify(data), index * 3],
      );
    }

    // 60 дней истории канала: плавный рост с колебаниями
    for (let day = 60; day >= 1; day--) {
      const subscribers = Math.round(1_150 + (60 - day) * 6.5 + Math.sin(day / 3) * 12);
      await db.query(
        `INSERT INTO channel_snapshots (user_id, channel_id, day, subscribers, views, videos)
              VALUES ($1, $2, current_date - $3::int, $4, $5, $6)`,
        [userId, DEMO_CHANNEL_ID, day, subscribers, subscribers * 120, 40 + Math.floor((60 - day) / 7)],
      );
    }

    // Переписка с коучем
    await db.query(
      `INSERT INTO coach_messages (user_id, role, content) VALUES
         ($1, 'user', 'Почему последнее видео набрало меньше обычного?'),
         ($1, 'assistant', 'Первые 3 секунды не показывают результат. Попробуйте начать с готового кадра, а процесс показать после.')`,
      [userId],
    );
  }

  // Контент от администратора и обращения
  await db.query(`DELETE FROM news WHERE title LIKE '[демо]%'`);
  await db.query(`DELETE FROM announcements WHERE text LIKE '[демо]%'`);
  await db.query(`DELETE FROM support_messages WHERE email LIKE '%@example.com'`);
  await db.query(
    `INSERT INTO news (title, body, link, created_at) VALUES
       ('[демо] Новый инструмент: аутлаеры', 'Находите видео, которые набрали больше, чем у канала подписчиков.', NULL, now() - interval '2 days'),
       ('[демо] Экспорт проектов в CSV', 'Pro-пользователи могут выгрузить любой проект в таблицу.', NULL, now() - interval '9 days')`,
  );
  await db.query(`INSERT INTO announcements (text) VALUES ('[демо] Сегодня с 23:00 до 23:30 — плановые работы.')`);
  await db.query(
    `INSERT INTO support_messages (name, email, topic, message, status, created_at) VALUES
       ('Мария', 'maria@example.com', 'billing', 'Списали оплату, но Pro не включился. Помогите, пожалуйста.', 'new', now() - interval '3 hours'),
       ('Олжас', 'olzhas@example.com', 'question', 'Можно ли подключить два канала к одному аккаунту?', 'answered', now() - interval '2 days'),
       ('Студия «Кадр»', 'studio@example.com', 'partnership', 'Хотим обсудить тариф для команды из 5 авторов.', 'new', now() - interval '1 day')`,
  );
  await db.query(`INSERT INTO audit_log (action, meta, created_at) VALUES ('demo.seeded', $1, now())`, [
    JSON.stringify({ accounts: emails.length }),
  ]);
});

console.log('✔ Демо-данные загружены. Пароль всех аккаунтов: demo12345');
for (const account of ACCOUNTS)
  console.log(
    `   ${account.email.padEnd(24)} ${account.role ?? account.plan ?? (account.blocked ? 'blocked' : 'free')}`,
  );
await pool.end();
