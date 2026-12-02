/**
 * Проверка входных данных форм через Zod.
 */
import { z } from 'zod';
import { AppError } from './errors.js';

/** Разобрать данные по схеме или бросить ошибку VALIDATION (422). */
export function parse(schema, data) {
  const result = schema.safeParse(data);
  if (!result.success) throw new AppError('VALIDATION', 422);
  return result.data;
}

// Общие поля, которые повторяются в разных формах
export const fields = {
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(8).max(128),
  name: z.string().trim().min(2).max(100),
  uuid: z.uuid(),
  checkbox: z.preprocess((value) => value === 'on' || value === 'true', z.boolean()),
};
