/**
 * Мои проекты: сохранение результатов, просмотр, удаление, экспорт CSV (Pro).
 */
import { Router } from 'express';
import { z } from 'zod';
import { UpgradeError } from '#src/lib/errors.js';
import { fields, parse } from '#src/lib/validate.js';
import * as projects from '#src/services/projects.js';

const router = Router();

const SaveSchema = z.object({ token: fields.uuid, title: z.string().trim().min(1).max(120) });
const idParam = (req) => parse(fields.uuid, req.params.id);

router.get('/', async (req, res) => {
  res.render('work/projects/index.njk', { projects: await projects.list(req.user.id), tools: projects.TOOLS });
});

// Кнопка «Сохранить» под результатом инструмента
router.post('/', async (req, res) => {
  const { token, title } = parse(SaveSchema, req.body);
  const project = await projects.saveFromResult(req.user, token, title);
  res.render('partials/saved.njk', { project });
});

router.get('/:id', async (req, res) => {
  const project = await projects.find(req.user.id, idParam(req));
  res.render('work/projects/show.njk', { project, tools: projects.TOOLS });
});

router.get('/:id/export.csv', async (req, res) => {
  if (req.user.plan !== 'pro') throw new UpgradeError();
  const project = await projects.find(req.user.id, idParam(req));
  res
    .type('text/csv; charset=utf-8')
    .attachment(`signal-${project.tool}-${project.created_at.toISOString().slice(0, 10)}.csv`)
    .send(projects.toCsv(project));
});

// htmx удаляет строку таблицы: пустой ответ + swap outerHTML
router.delete('/:id', async (req, res) => {
  await projects.remove(req.user.id, idParam(req));
  res.send('');
});

export default router;
