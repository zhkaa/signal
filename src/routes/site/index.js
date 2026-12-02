/**
 * Маршруты лендинга (signal.web): страницы для посетителей и поисковиков.
 * Вход и кабинет живут на APP_URL — старые адреса сюда перенаправляются туда.
 */
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '#src/config.js';
import { AppError } from '#src/lib/errors.js';
import { fields } from '#src/lib/validate.js';
import * as support from '#src/services/support.js';
import { company } from './company.js';
import { LEGAL } from './legal.js';
import { TOOLS, TOOL_GROUPS, findTool } from './tools.js';

const router = Router();

// Данные, нужные почти каждой странице лендинга
router.use((req, res, next) => {
  Object.assign(res.locals, {
    company,
    tools: TOOLS,
    toolGroups: TOOL_GROUPS,
    canonical: `${config.siteUrl}${req.path === '/' ? '/' : req.path}`,
  });
  next();
});

// ── Основные страницы ──

router.get('/', (req, res) => res.render('site/home.njk', { accountDeleted: req.query.account === 'deleted' }));
router.get('/features', (req, res) => res.render('site/features.njk'));
router.get('/pricing', (req, res) => res.render('site/pricing.njk'));
router.get('/faq', (req, res) => res.render('site/faq.njk'));
router.get('/about', (req, res) => res.render('site/about.njk'));

router.get('/tools/:slug', (req, res) => {
  const tool = findTool(req.params.slug);
  if (!tool) throw new AppError('NOT_FOUND', 404);
  res.render('site/tool.njk', { tool, others: TOOLS.filter((t) => t.slug !== tool.slug).slice(0, 3) });
});

// ── Юридические документы ──

router.get('/legal', (req, res) => res.redirect(301, '/legal/terms'));
router.get('/legal/:slug', (req, res) => {
  // Object.hasOwn: адреса вроде /legal/__proto__ не должны находить свойства прототипа
  const doc = Object.hasOwn(LEGAL, req.params.slug) ? LEGAL[req.params.slug] : null;
  if (!doc) throw new AppError('NOT_FOUND', 404);
  res.render('site/legal.njk', { doc, slug: req.params.slug, docs: LEGAL });
});

// ── Контакты: форма обращения ──

const ContactSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: fields.email,
  topic: z.enum(Object.keys(support.TOPICS)),
  message: z.string().trim().min(10).max(5000),
});

// 5 обращений в час с одного IP — защита от спама
const contactLimiter = rateLimit({
  windowMs: 60 * 60_000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: (req) => req.method !== 'POST',
  handler: (req, res, next) => next(new AppError('TOO_MANY_REQUESTS', 429)),
});

const contactPage = (res, locals = {}) =>
  res.status(locals.errors ? 422 : 200).render('site/contact.njk', { topics: support.TOPICS, values: {}, ...locals });

router.get('/contact', (req, res) => contactPage(res, { values: { topic: req.query.topic } }));

router.post('/contact', contactLimiter, async (req, res) => {
  const values = { name: req.body.name, email: req.body.email, topic: req.body.topic, message: req.body.message };
  const parsed = ContactSchema.safeParse(req.body);
  if (!parsed.success) {
    const errors = Object.fromEntries(parsed.error.issues.map((issue) => [issue.path[0], true]));
    return contactPage(res, { values, errors });
  }
  await support.create({ ...parsed.data, userId: req.user?.id ?? null, ip: req.ip });
  contactPage(res, { sent: true });
});

// ── Для поисковиков ──

const PAGES = [
  ['/', '1.0', 'weekly'],
  ['/features', '0.9', 'monthly'],
  ...TOOLS.map((tool) => [`/tools/${tool.slug}`, '0.8', 'monthly']),
  ['/pricing', '0.9', 'monthly'],
  ['/faq', '0.6', 'monthly'],
  ['/about', '0.5', 'yearly'],
  ['/contact', '0.5', 'yearly'],
  ...Object.keys(LEGAL).map((slug) => [`/legal/${slug}`, '0.3', 'yearly']),
];

router.get('/sitemap.xml', (req, res) => {
  const urls = PAGES.map(
    ([path, priority, freq]) =>
      `  <url><loc>${config.siteUrl}${path}</loc><changefreq>${freq}</changefreq><priority>${priority}</priority></url>`,
  ).join('\n');
  res
    .type('application/xml')
    .send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
    );
});

router.get('/robots.txt', (req, res) => {
  res.type('text/plain').send(`User-agent: *\nAllow: /\n\nSitemap: ${config.siteUrl}/sitemap.xml\n`);
});

// Привычные адреса входа ведут в инструмент
for (const path of ['/login', '/register', '/dashboard', '/forgot-password']) {
  router.get(path, (req, res) => res.redirect(301, `${config.appUrl}${path}`));
}

export default router;
