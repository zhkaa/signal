/**
 * Настройки приложения из переменных окружения.
 * Все значения проверяются один раз при старте: если чего-то не хватает,
 * сервер падает сразу с понятным сообщением, а не в середине запроса.
 *
 * Сайт работает на двух адресах одного сервера:
 *  • SITE_URL — лендинг для поисковиков (signal.web)
 *  • APP_URL  — сам инструмент после входа (work.signal.web)
 */
import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .default('false')
  .transform((value) => value === 'true' || value === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  SITE_URL: z.url().default('http://localhost:3000'),
  APP_URL: z.url().default('http://work.localhost:3000'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL обязателен'),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET должен быть не короче 32 символов'),

  YOUTUBE_API_KEY: z.string().default(''),
  GOOGLE_CLIENT_ID: z.string().default(''),
  GOOGLE_CLIENT_SECRET: z.string().default(''),

  SMTP_URL: z.string().default(''),
  MAIL_FROM: z.string().default('Signal <no-reply@signal.web>'),
  SUPPORT_EMAIL: z.email().default('support@signal.web'),

  PAYMENT_PROVIDER: z.enum(['test']).default('test'),
  DEMO_DATA: bool,
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

  ADMIN_EMAIL: z.email().default('admin@signal.local'),
  ADMIN_PASSWORD: z.string().min(8).default('admin12345'),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error('\n✖ Ошибка в .env:');
  for (const issue of parsed.error.issues) console.error(`  • ${issue.path.join('.')}: ${issue.message}`);
  console.error('\nСверь .env с файлом .env.example\n');
  process.exit(1);
}

const env = parsed.data;
const isProd = env.NODE_ENV === 'production';

// Опасные настройки в продакшене останавливают запуск, а не тихо работают
if (isProd) {
  const problems = [];
  if (env.DEMO_DATA) problems.push('DEMO_DATA=true запрещён в продакшене');
  if (env.ADMIN_PASSWORD === 'admin12345') problems.push('смените ADMIN_PASSWORD');
  if (env.ADMIN_EMAIL === 'admin@signal.local') problems.push('укажите настоящий ADMIN_EMAIL (свою почту)');
  if (!env.SITE_URL.startsWith('https://') || !env.APP_URL.startsWith('https://'))
    problems.push('SITE_URL и APP_URL должны быть https://');
  if (problems.length) {
    console.error(`\n✖ Небезопасная конфигурация продакшена:\n  • ${problems.join('\n  • ')}\n`);
    process.exit(1);
  }
}

const trim = (url) => url.replace(/\/$/, '');

export const config = {
  env: env.NODE_ENV,
  isProd,
  isTest: env.NODE_ENV === 'test',
  port: env.PORT,

  siteUrl: trim(env.SITE_URL),
  appUrl: trim(env.APP_URL),
  siteHost: new URL(env.SITE_URL).hostname,
  appHost: new URL(env.APP_URL).hostname,

  databaseUrl: env.DATABASE_URL,
  sessionSecret: env.SESSION_SECRET,

  youtubeKey: env.YOUTUBE_API_KEY,
  google: {
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    enabled: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
  },

  mail: { smtpUrl: env.SMTP_URL, from: env.MAIL_FROM, support: env.SUPPORT_EMAIL },
  paymentProvider: env.PAYMENT_PROVIDER,
  demoData: env.DEMO_DATA,
  logLevel: env.LOG_LEVEL,

  admin: { email: env.ADMIN_EMAIL.toLowerCase(), password: env.ADMIN_PASSWORD },
};
