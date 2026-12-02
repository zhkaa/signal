/**
 * Отправка писем. С SMTP_URL — через SMTP-сервер (Postmark, Mailgun, Яндекс 360, свой),
 * без него письмо печатается в лог: удобно в разработке, ссылку можно скопировать из консоли.
 * Тексты писем — шаблоны в src/views/emails/.
 */
import nodemailer from 'nodemailer';
import nunjucks from 'nunjucks';
import { config } from '#src/config.js';
import { logger } from '#src/lib/logger.js';

const transport = config.mail.smtpUrl ? nodemailer.createTransport(config.mail.smtpUrl) : null;

if (!transport && config.isProd) logger.warn('mail.disabled', { reason: 'SMTP_URL не задан — письма не уходят' });

/** Последнее «отправленное» письмо — для тестов без SMTP. */
export const outbox = [];

/**
 * @param {object} message
 * @param {string} message.to
 * @param {string} message.template имя шаблона в views/emails без расширения
 * @param {object} [message.data]   переменные шаблона
 */
export async function send({ to, template, data = {} }) {
  const locals = { ...data, appUrl: config.appUrl, siteUrl: config.siteUrl, support: config.mail.support };
  const html = nunjucks.render(`emails/${template}.njk`, locals);
  const subject = html.match(/<title>(.*?)<\/title>/s)?.[1]?.trim() ?? 'Signal';
  const text = html
    .replace(/<style[\s\S]*?<\/style>|<title[\s\S]*?<\/title>/g, '')
    .replace(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/g, '$2: $1')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (config.isTest) {
    outbox.push({ to, subject, text, template, data });
    return;
  }
  if (!transport) {
    // В продакшене текст письма (в нём одноразовые ссылки) в логи не пишем никогда
    if (config.isProd) return logger.warn('mail.not_sent', { to, template, reason: 'SMTP_URL не задан' });
    logger.info('mail.preview', { to, subject });
    console.log(`\n──── Письмо для ${to} ────\n${subject}\n\n${text}\n──────────────\n`);
    return;
  }
  try {
    await transport.sendMail({ from: config.mail.from, to, subject, html, text });
    logger.info('mail.sent', { to, template });
  } catch (error) {
    // Письмо не должно ронять регистрацию или сброс пароля: пользователь может запросить повтор
    logger.error('mail.failed', { to, template, error });
  }
}
