/**
 * Настройки сайта, которые меняет администратор (провайдер AI, модель, ключ).
 */
import { one, query } from '#src/db/pool.js';

export const AI_PROVIDERS = {
  openai: { label: 'OpenAI', models: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4.1'] },
  anthropic: { label: 'Anthropic (Claude)', models: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'] },
  google: { label: 'Google (Gemini)', models: ['gemini-2.5-flash', 'gemini-2.5-pro'] },
  openrouter: {
    label: 'OpenRouter',
    models: ['openai/gpt-4o-mini', 'anthropic/claude-sonnet-5.5', 'google/gemini-2.5-flash'],
  },
};

export const get = () => one('SELECT ai_provider, ai_model, ai_key FROM app_settings WHERE id = 1');

/** Пустой ключ = оставить прежний (поле ключа в форме не показывает сохранённое значение). */
export const saveAi = ({ provider, model, key }) =>
  query(
    `UPDATE app_settings
        SET ai_provider = $1, ai_model = $2, ai_key = coalesce(nullif($3, ''), ai_key), updated_at = now()
      WHERE id = 1`,
    [provider, model, key],
  );
