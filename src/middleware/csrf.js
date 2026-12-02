/**
 * Защита от CSRF: случайный токен в сессии.
 * Обычные формы отправляют его скрытым полем _csrf,
 * htmx — заголовком X-CSRF-Token (см. hx-headers в layouts/base.njk).
 *
 * Токен (а значит, и сессия в базе) создаётся только там, где есть формы:
 * на инструменте и на странице контактов лендинга. Поисковые роботы и случайные
 * посетители лендинга не плодят строки в таблице sessions.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from '#src/config.js';
import { AppError } from '#src/lib/errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Вебхуки платёжных провайдеров приходят без сессии и проверяются подписью
const EXEMPT = [/^\/billing\/webhook\//];

// Страницы лендинга, где есть формы
const SITE_FORMS = [/^\/contact\/?$/];

/** Сравнение без утечки по времени; длина сравнивается в байтах (не-ASCII не роняет сервер). */
function equal(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function csrf(req, res, next) {
  const exempt = EXEMPT.some((pattern) => pattern.test(req.path));
  const needsToken =
    req.hostname === config.appHost || SITE_FORMS.some((pattern) => pattern.test(req.path)) || req.session.csrf;

  if (needsToken && !exempt) req.session.csrf ??= randomBytes(24).toString('base64url');
  res.locals.csrfToken = req.session.csrf ?? '';

  if (SAFE_METHODS.has(req.method) || exempt) return next();

  const sent = String(req.get('X-CSRF-Token') ?? req.body?._csrf ?? '');
  if (!sent || !req.session.csrf || !equal(sent, req.session.csrf)) return next(new AppError('CSRF', 403));
  next();
}
