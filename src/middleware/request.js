/**
 * Служебное для каждого запроса: id запроса (виден в логах и заголовке X-Request-Id)
 * и короткая строка access-лога по завершении.
 */
import { randomUUID } from 'node:crypto';
import { logger } from '#src/lib/logger.js';

const STATIC = /^\/(assets|css|js|vendor|favicon)/;

export function requestContext(req, res, next) {
  req.id = randomUUID();
  res.set('X-Request-Id', req.id);

  if (STATIC.test(req.path)) return next();

  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'debug';
    logger[level]('http', {
      id: req.id,
      host: req.hostname,
      method: req.method,
      path: req.path,
      status: res.statusCode,
      ms: Math.round(ms),
      user: req.user?.id,
    });
  });
  next();
}
