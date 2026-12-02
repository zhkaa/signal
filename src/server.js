/**
 * Точка входа: запускает HTTP-сервер и плановую уборку базы.
 * Разработка: npm run dev   |   Продакшен: npm start
 */
import { config } from './config.js';
import { createApp } from './app.js';
import { pool } from './db/pool.js';
import { logger } from './lib/logger.js';
import { cleanup } from './services/maintenance.js';

const app = createApp();

const server = app.listen(config.port, () => {
  logger.info('server.started', { site: config.siteUrl, app: config.appUrl, env: config.env, demo: config.demoData });
  if (!config.isProd) console.log(`\nЛендинг:    ${config.siteUrl}\nИнструмент: ${config.appUrl}\n`);
});

// Медленные клиенты не держат соединения бесконечно
server.headersTimeout = 20_000;
server.requestTimeout = 60_000;

// Раз в час — уборка просроченных токенов, кэша и старых записей
const cleanupTimer = setInterval(cleanup, 3_600_000);
cleanupTimer.unref();

// Корректное завершение: дожидаемся текущих запросов и закрываем пул БД
function shutdown(signal) {
  logger.info('server.stopping', { signal });
  clearInterval(cleanupTimer);
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (error) => logger.error('unhandledRejection', { error }));
