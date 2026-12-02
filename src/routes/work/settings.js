/**
 * Настройки: профиль, пароль, YouTube-канал, выгрузка данных и удаление аккаунта.
 * Формы отправляются через htmx и получают в ответ сообщение-результат.
 */
import { Router } from 'express';
import { z } from 'zod';
import { config } from '#src/config.js';
import { AppError } from '#src/lib/errors.js';
import { fields, parse } from '#src/lib/validate.js';
import { signOut } from '#src/middleware/auth.js';
import * as audit from '#src/services/audit.js';
import * as mailer from '#src/services/mailer.js';
import * as users from '#src/services/users.js';
import { withUsage } from '#src/services/usage.js';
import { channelProfile } from '#src/services/youtube.js';

const router = Router();

const ok = (res, message) => res.render('partials/alert.njk', { message, tone: 'success' });

router.get('/', (req, res) => res.render('work/settings/index.njk'));

router.post('/profile', async (req, res) => {
  const { name } = parse(z.object({ name: fields.name }), req.body);
  await users.updateName(req.user.id, name);
  res.set('HX-Refresh', 'true').end(); // имя есть в шапке — обновляем страницу целиком
});

router.post('/password', async (req, res) => {
  const { current, next } = parse(
    z.object({ current: z.string().max(128).default(''), next: fields.password }),
    req.body,
  );
  await users.changePassword(req.user.id, current, next);
  await users.revokeSessions(req.user.id, req.sessionID); // остальные устройства выходят
  await audit.record({ action: 'auth.password_changed', actorId: req.user.id, ip: req.ip });
  await mailer.send({ to: req.user.email, template: 'password-changed', data: { name: req.user.name } });
  ok(res, 'Пароль обновлён. На других устройствах нужно войти заново.');
});

router.post('/channel', async (req, res) => {
  const { ref } = req.body;
  if (typeof ref !== 'string' || ref.length > 200) throw new AppError('CHANNEL_REFERENCE');
  const profile = await withUsage(req.user, 'research', () => channelProfile(ref, 1));
  await users.setChannel(req.user.id, profile.id);
  res.render('work/settings/_channel.njk', { channel: profile });
});

router.delete('/channel', async (req, res) => {
  await users.setChannel(req.user.id, null);
  res.render('work/settings/_channel.njk', { channel: null });
});

// Все свои данные одним файлом
router.get('/export.json', async (req, res) => {
  const data = await users.exportData(req.user.id);
  await audit.record({ action: 'account.exported', actorId: req.user.id, ip: req.ip });
  res
    .type('application/json')
    .attachment(`signal-data-${new Date().toISOString().slice(0, 10)}.json`)
    .send(JSON.stringify(data, null, 2));
});

// Удаление аккаунта: нужен пароль (если он есть) и слово «удалить»
router.post('/delete', async (req, res) => {
  const { password, confirm } = parse(
    z.object({ password: z.string().max(128).default(''), confirm: z.string().trim().toLowerCase() }),
    req.body,
  );
  if (confirm !== 'удалить') throw new AppError('VALIDATION', 422);

  const { id, email } = req.user;
  await users.deleteAccount(id, password);
  await audit.record({ action: 'account.deleted', meta: { email }, ip: req.ip });
  await signOut(req);
  res.set('HX-Redirect', `${config.siteUrl}/?account=deleted`).end();
});

export default router;
