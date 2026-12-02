/**
 * Логи. В продакшене — одна JSON-строка на событие (удобно для journald, Docker и
 * сервисов сбора логов), в разработке — читаемый текст.
 *
 * logger.info('payment.paid', { paymentId, userId })
 */
import { config } from '#src/config.js';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = LEVELS[config.logLevel];

// Поля, которые никогда не должны попасть в логи
const SECRET_KEYS = /pass(word)?|token|secret|key|cookie|authorization/i;

function scrub(meta) {
  if (!meta || typeof meta !== 'object') return meta;
  return Object.fromEntries(
    Object.entries(meta).map(([key, value]) => [key, SECRET_KEYS.test(key) ? '[скрыто]' : value]),
  );
}

function write(level, event, meta) {
  if (LEVELS[level] < threshold || config.isTest) return;
  const data = scrub(meta);
  if (data?.error instanceof Error) data.error = { message: data.error.message, stack: data.error.stack };

  if (config.isProd) {
    console.log(JSON.stringify({ time: new Date().toISOString(), level, event, ...data }));
  } else {
    const extra = data ? ` ${JSON.stringify(data)}` : '';
    (level === 'error' ? console.error : console.log)(`[${level}] ${event}${extra}`);
  }
}

export const logger = {
  debug: (event, meta) => write('debug', event, meta),
  info: (event, meta) => write('info', event, meta),
  warn: (event, meta) => write('warn', event, meta),
  error: (event, meta) => write('error', event, meta),
};
