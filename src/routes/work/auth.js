/**
 * Аккаунт: вход, регистрация, выход, подтверждение почты, восстановление пароля,
 * вход через Google (OAuth 2.0 без сторонних библиотек).
 */
import { Router } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { config } from '#src/config.js';
import { AppError } from '#src/lib/errors.js';
import { fields } from '#src/lib/validate.js';
import { requireUser, safeReturn, signIn, signOut } from '#src/middleware/auth.js';
import * as audit from '#src/services/audit.js';
import * as mailer from '#src/services/mailer.js';
import * as tokens from '#src/services/tokens.js';
import * as users from '#src/services/users.js';

const router = Router();

// ── Ограничения частоты ──
const limits = (limit, windowMinutes, extra = {}) =>
  rateLimit({
    windowMs: windowMinutes * 60_000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: (req) => req.method !== 'POST',
    handler: (req, res, next) => next(new AppError('TOO_MANY_REQUESTS', 429)),
    ...extra,
  });

/** Ключ по почте в том же виде, в каком её проверяет схема (без пробелов, строчными). Пустая — по IP. */
const emailKey = (prefix) => (req) => {
  const email = String(req.body?.email ?? '')
    .trim()
    .toLowerCase()
    .slice(0, 254);
  return email ? `${prefix}:${email}` : `${prefix}:ip:${ipKeyGenerator(req.ip)}`;
};

// 20 попыток с одного IP за 15 минут (в тестах все запросы идут с одного IP — там лимит выше)
const perIp = limits(config.isTest ? 1000 : 20, 15);
// 10 неудачных попыток входа в один аккаунт за 15 минут — перебор с разных IP тоже упрётся;
// успешный вход попытки не тратит
const perAccount = limits(10, 15, { keyGenerator: emailKey('login'), skipSuccessfulRequests: true });
// Не больше 5 писем на один адрес в час
const perMail = limits(5, 60, { keyGenerator: emailKey('mail') });
// Повторное письмо подтверждения — 5 в час на пользователя
const perResend = limits(5, 60, { keyGenerator: (req) => `resend:${req.user.id}` });

// ── Схемы ──
const LoginSchema = z.object({ email: fields.email, password: z.string().min(1).max(128) });
const RegisterSchema = z.object({
  name: fields.name,
  email: fields.email,
  password: fields.password,
  terms: z.literal('on', { error: 'terms' }),
});
const EmailSchema = z.object({ email: fields.email });
const ResetSchema = z.object({ token: z.string().min(20).max(100), password: fields.password });

/** Перерисовать форму с ошибкой, сохранив введённое (кроме пароля). */
function renderForm(res, view, locals = {}) {
  res.status(locals.error ? 422 : 200).render(view, locals);
}

const redirectIfSignedIn = (req, res, next) => (req.user ? res.redirect('/dashboard') : next());

async function sendVerification(user) {
  const token = await tokens.issue(user.id, 'verify_email');
  await mailer.send({
    to: user.email,
    template: 'verify-email',
    data: { link: `${config.appUrl}/verify-email?token=${token}` },
  });
}

// ── Вход ──

router.get('/login', redirectIfSignedIn, (req, res) =>
  renderForm(res, 'work/auth/login.njk', { next: safeReturn(req.query.next), notice: req.query.notice }),
);

router.post('/login', perIp, perAccount, async (req, res) => {
  const next = safeReturn(req.body.next);
  const values = { email: req.body.email };
  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success)
    return renderForm(res, 'work/auth/login.njk', { error: 'Введите почту и пароль.', values, next });

  try {
    const user = await users.authenticate(parsed.data);
    await signIn(req, user.id);
    await users.touchLogin(user.id);
    await audit.record({ action: 'auth.login', actorId: user.id, ip: req.ip });
    res.redirect(303, next);
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    await audit.record({ action: 'auth.login_failed', meta: { email: parsed.data.email }, ip: req.ip });
    renderForm(res, 'work/auth/login.njk', { error: error.message, values, next });
  }
});

// ── Регистрация ──

router.get('/register', redirectIfSignedIn, (req, res) => renderForm(res, 'work/auth/register.njk'));

router.post('/register', perIp, async (req, res) => {
  const values = { name: req.body.name, email: req.body.email };
  const parsed = RegisterSchema.safeParse(req.body);
  if (!parsed.success) {
    const termsMissing = parsed.error.issues.some((issue) => issue.path[0] === 'terms');
    const error = termsMissing
      ? 'Чтобы создать аккаунт, примите условия оферты и политику конфиденциальности.'
      : 'Имя — от 2 символов, корректная почта и пароль от 8 символов.';
    return renderForm(res, 'work/auth/register.njk', { error, values });
  }

  try {
    const user = await users.register(parsed.data);
    await signIn(req, user.id);
    await users.touchLogin(user.id);
    await audit.record({ action: 'auth.register', actorId: user.id, ip: req.ip });
    await sendVerification(user);
    res.redirect(303, '/dashboard');
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    renderForm(res, 'work/auth/register.njk', { error: error.message, values });
  }
});

// ── Выход ──

router.post('/logout', async (req, res) => {
  await signOut(req);
  res.clearCookie(config.isProd ? '__Host-signal' : 'signal.sid', { path: '/' }).redirect(303, `${config.siteUrl}/`);
});

// ── Подтверждение почты ──

router.get('/verify-email', async (req, res) => {
  const userId = await tokens.consume(req.query.token, 'verify_email');
  if (userId) {
    await users.markEmailVerified(userId);
    await audit.record({ action: 'auth.email_verified', actorId: userId, ip: req.ip });
  }
  res.status(userId ? 200 : 410).render('work/auth/message.njk', {
    title: userId ? 'Почта подтверждена' : 'Ссылка устарела',
    message: userId
      ? 'Спасибо! Теперь мы сможем присылать письма о подписке и восстановлении доступа.'
      : 'Ссылка уже использована или срок её действия истёк. Запросите новое письмо в настройках.',
    action: req.user ? { href: '/dashboard', label: 'Перейти в кабинет' } : { href: '/login', label: 'Войти' },
  });
});

router.post('/verify-email/resend', requireUser, perResend, async (req, res) => {
  if (!req.user.email_verified_at) await sendVerification(req.user);
  res.render('partials/alert.njk', { message: `Письмо отправлено на ${req.user.email}.`, tone: 'success' });
});

// ── Восстановление пароля ──

router.get('/forgot-password', (req, res) => renderForm(res, 'work/auth/forgot.njk'));

router.post('/forgot-password', perIp, perMail, async (req, res) => {
  const parsed = EmailSchema.safeParse(req.body);
  if (!parsed.success) {
    return renderForm(res, 'work/auth/forgot.njk', { error: 'Введите почту, указанную при регистрации.' });
  }

  const user = await users.findByEmail(parsed.data.email);
  if (user && !user.is_blocked) {
    const token = await tokens.issue(user.id, 'reset_password');
    await mailer.send({
      to: user.email,
      template: 'reset-password',
      data: { name: user.name, link: `${config.appUrl}/reset-password?token=${token}` },
    });
    await audit.record({ action: 'auth.reset_requested', actorId: user.id, ip: req.ip });
  }
  // Ответ одинаковый для любой почты — нельзя узнать, есть ли аккаунт
  renderForm(res, 'work/auth/forgot.njk', { sent: parsed.data.email });
});

router.get('/reset-password', async (req, res) => {
  const token = String(req.query.token ?? '');
  const valid = await tokens.peek(token, 'reset_password');
  renderForm(res, 'work/auth/reset.njk', { token, expired: !valid });
});

router.post('/reset-password', perIp, async (req, res) => {
  const parsed = ResetSchema.safeParse(req.body);
  if (!parsed.success) {
    return renderForm(res, 'work/auth/reset.njk', { token: req.body.token, error: 'Пароль — от 8 до 128 символов.' });
  }

  const userId = await tokens.consume(parsed.data.token, 'reset_password');
  if (!userId) return res.status(410).render('work/auth/reset.njk', { expired: true });

  await users.setPassword(userId, parsed.data.password);
  await users.markEmailVerified(userId); // письмо дошло — значит, почта рабочая
  await users.revokeSessions(userId);
  await audit.record({ action: 'auth.password_reset', actorId: userId, ip: req.ip });
  res.redirect(303, '/login?notice=password-reset');
});

// ── Вход через Google ──

const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_USER = 'https://openidconnect.googleapis.com/v1/userinfo';
const redirectUri = `${config.appUrl}/auth/google/callback`;

router.get('/auth/google', (req, res) => {
  if (!config.google.enabled) throw new AppError('NOT_FOUND', 404);

  req.session.oauthState = randomBytes(16).toString('base64url');
  const url = new URL(GOOGLE_AUTH);
  url.search = new URLSearchParams({
    client_id: config.google.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state: req.session.oauthState,
    prompt: 'select_account',
  });
  res.redirect(url.toString());
});

router.get('/auth/google/callback', async (req, res) => {
  const { code, state } = req.query;
  const expected = req.session.oauthState;
  delete req.session.oauthState;

  try {
    if (!config.google.enabled || typeof code !== 'string' || !expected || state !== expected) {
      throw new AppError('GOOGLE_FAILED');
    }

    const tokenResponse = await fetch(GOOGLE_TOKEN, {
      method: 'POST',
      body: new URLSearchParams({
        code,
        client_id: config.google.clientId,
        client_secret: config.google.clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const { access_token: accessToken } = await tokenResponse.json();
    if (!accessToken) throw new AppError('GOOGLE_FAILED');

    const profileResponse = await fetch(GOOGLE_USER, {
      headers: { authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    const profile = await profileResponse.json();
    if (!profile.email || !profile.email_verified) throw new AppError('GOOGLE_FAILED');

    const user = await users.upsertGoogleUser({
      googleId: profile.sub,
      email: profile.email.toLowerCase(),
      name: profile.name || profile.email.split('@')[0],
    });
    await signIn(req, user.id);
    await users.touchLogin(user.id);
    await audit.record({ action: 'auth.login_google', actorId: user.id, ip: req.ip });
    res.redirect('/dashboard');
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    renderForm(res, 'work/auth/login.njk', { error: error.message, next: '/dashboard' });
  }
});

export default router;
