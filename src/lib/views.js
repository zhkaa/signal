/**
 * Шаблонизатор Nunjucks: автоэкранирование HTML, фильтры форматирования
 * и глобальные переменные, доступные во всех шаблонах.
 */
import nunjucks from 'nunjucks';
import { join } from 'node:path';
import { config } from '#src/config.js';
import { COMPARISON, PLANS, PRO_FEATURES } from '#src/plans.js';
import * as format from './format.js';

export function setupViews(app) {
  const env = nunjucks.configure(join(import.meta.dirname, '..', 'views'), {
    autoescape: true,
    express: app,
    noCache: !config.isProd,
    throwOnUndefined: false,
    trimBlocks: true,
    lstripBlocks: true,
  });

  for (const [name, fn] of Object.entries(format)) env.addFilter(name, fn);
  env.addFilter('json', (value) => JSON.stringify(value));
  env.addFilter('pluck', (list, key) => (list ?? []).map((item) => item[key]));

  env.addGlobal('PLANS', PLANS);
  env.addGlobal('PRO_FEATURES', PRO_FEATURES);
  env.addGlobal('COMPARISON', COMPARISON);
  env.addGlobal('googleEnabled', config.google.enabled);
  env.addGlobal('siteUrl', config.siteUrl);
  env.addGlobal('appUrl', config.appUrl);
  env.addGlobal('supportEmail', config.mail.support);
  env.addGlobal('demoMode', config.demoData);
  env.addGlobal('year', new Date().getFullYear());
  // Версия статики: меняется при каждом запуске сервера, чтобы браузеры не держали старые CSS/JS
  env.addGlobal('assetVersion', Date.now().toString(36));

  app.set('view engine', 'njk');
  return env;
}
