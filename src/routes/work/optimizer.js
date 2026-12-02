/**
 * AI-оптимизатор: заголовки, описание, теги, хэштеги и чек-лист для видео.
 */
import { Router } from 'express';
import { z } from 'zod';
import { parse } from '#src/lib/validate.js';
import * as assistant from '#src/services/assistant.js';
import { rememberResult } from '#src/services/projects.js';
import { withUsage } from '#src/services/usage.js';

const router = Router();

const Schema = z.object({
  topic: z.string().trim().min(10).max(1000),
  audience: z.string().trim().max(100).default(''),
  format: z.enum(['shorts', 'long']).default('shorts'),
  language: z.enum(['ru', 'en', 'kk']).default('ru'),
});

router.get('/', (req, res) => res.render('work/optimizer/index.njk'));

router.post('/', async (req, res) => {
  const input = parse(Schema, req.body);
  const data = await withUsage(req.user, 'ai', () => assistant.optimize(input));
  res.render('work/optimizer/_result.njk', { data, token: await rememberResult(req.user.id, 'optimizer', data) });
});

export default router;
