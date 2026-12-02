/**
 * Обработка 404 и ошибок.
 * Для htmx-запросов отдаём маленький фрагмент (alert или предложение Pro),
 * для обычных — страницу ошибки в оформлении своего адреса (лендинг или инструмент).
 * Подробности ошибки (стек, SQL) пользователю не показываются никогда — только в лог.
 */
import { ZodError } from 'zod';
import { AppError, MESSAGES, UpgradeError } from '#src/lib/errors.js';
import { logger } from '#src/lib/logger.js';

export function notFound(req, res, next) {
  next(new AppError('NOT_FOUND', 404));
}

// Express узнаёт обработчик ошибок по четырём аргументам — `next` обязателен, даже если не используется
export function errorHandler(error, req, res, next) {
  // Слишком большое или битое тело запроса от body-parser
  const parserError = error?.type === 'entity.too.large' || error?.type === 'entity.parse.failed';
  const appError =
    error instanceof AppError
      ? error
      : error instanceof ZodError || parserError
        ? new AppError('VALIDATION', parserError ? 413 : 422)
        : null;

  if (!appError) logger.error('unhandled', { id: req.id, method: req.method, path: req.path, error });

  const status = appError?.status ?? 500;
  const message = appError?.message ?? MESSAGES.REQUEST_FAILED;
  if (res.headersSent) return next(error);

  if (req.get('HX-Request')) {
    const view = error instanceof UpgradeError ? 'partials/upgrade.njk' : 'partials/alert.njk';
    return res.status(status).render(view, { message, tone: 'danger' });
  }

  const area = res.locals.area ?? 'site';
  res.status(status).render(`${area}/error.njk`, { status, message, requestId: req.id });
}
