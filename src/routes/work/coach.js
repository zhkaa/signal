/**
 * AI-коуч: чат с историей в базе. Каждое сообщение — единица лимита «coach».
 */
import { Router } from 'express';
import { z } from 'zod';
import { parse } from '#src/lib/validate.js';
import * as assistant from '#src/services/assistant.js';
import { withUsage } from '#src/services/usage.js';

const router = Router();

const MessageSchema = z.object({ message: z.string().trim().min(1).max(2000) });

router.get('/', async (req, res) => {
  res.render('work/coach/index.njk', { messages: await assistant.messages(req.user.id) });
});

// Возвращает пару сообщений (вопрос + ответ), htmx добавляет их в конец чата
router.post('/', async (req, res) => {
  const { message } = parse(MessageSchema, req.body);
  const answer = await withUsage(req.user, 'coach', () => assistant.ask(req.user, message));
  res.render('work/coach/_messages.njk', {
    messages: [
      { role: 'user', content: message },
      { role: 'assistant', content: answer },
    ],
  });
});

router.post('/clear', async (req, res) => {
  await assistant.clear(req.user.id);
  res.render('work/coach/_messages.njk', { messages: [] });
});

export default router;
