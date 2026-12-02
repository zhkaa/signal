/**
 * Сессия пользователя: загрузка из базы и проверки доступа.
 */
import { AppError } from '#src/lib/errors.js';
import * as users from '#src/services/users.js';

// Сессия живёт не дольше 30 дней с момента входа, даже если ей постоянно пользуются
const MAX_SESSION_AGE = 30 * 24 * 3600 * 1000;
// Анонимная сессия (только CSRF-токен формы) живёт час
const ANONYMOUS_AGE = 3600 * 1000;

/** Кладёт текущего пользователя в req.user и res.locals.user (или null). */
export async function loadUser(req, res, next) {
  const id = req.session.userId;
  const expired = id && Date.now() - (req.session.signedInAt ?? 0) > MAX_SESSION_AGE;
  const user = id && !expired ? await users.findForRequest(id) : null;

  if (!user) {
    // Нет пользователя, заблокирован, удалён или сессия слишком старая — выходим
    if (id) delete req.session.userId;
    if (req.session.cookie.originalMaxAge !== ANONYMOUS_AGE) req.session.cookie.maxAge = ANONYMOUS_AGE;
    req.user = res.locals.user = null;
  } else if (user.is_blocked) {
    delete req.session.userId;
    req.user = res.locals.user = null;
  } else {
    req.user = res.locals.user = user;
  }
  next();
}

/** Только для вошедших. Обычный запрос → редирект на /login, htmx → полная перезагрузка на /login. */
export function requireUser(req, res, next) {
  if (req.user) return next();

  const returnTo = encodeURIComponent(req.originalUrl);
  if (req.get('HX-Request')) {
    res.set('HX-Redirect', `/login?next=${returnTo}`).status(401).end();
  } else {
    res.redirect(`/login?next=${returnTo}`);
  }
}

export function requireAdmin(req, res, next) {
  if (req.user?.role === 'admin') return next();
  next(new AppError('FORBIDDEN', 403));
}

/** Войти: новая сессия (защита от фиксации сессии) + id пользователя. */
export function signIn(req, userId) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => {
      if (error) return reject(error);
      req.session.userId = userId;
      req.session.signedInAt = Date.now();
      req.session.cookie.maxAge = MAX_SESSION_AGE;
      req.session.save((saveError) => (saveError ? reject(saveError) : resolve()));
    });
  });
}

export function signOut(req) {
  return new Promise((resolve) => req.session.destroy(() => resolve()));
}

/**
 * Безопасный адрес возврата после входа: только путь на этом же сайте.
 * Отсекаем «//evil.example», «/\evil.example» (браузер читает \ как /), управляющие символы
 * и всё, что после разбора уводит на другой адрес.
 */
export function safeReturn(to) {
  const fallback = '/dashboard';
  if (typeof to !== 'string' || to.length > 500 || !to.startsWith('/')) return fallback;
  if (/[\\\s\u0000-\u001f]/.test(to) || to.startsWith('//')) return fallback;
  try {
    const url = new URL(to, 'http://internal.invalid');
    return url.origin === 'http://internal.invalid' ? url.pathname + url.search + url.hash : fallback;
  } catch {
    return fallback;
  }
}
