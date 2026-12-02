/**
 * Единый вход для AI-провайдеров (OpenAI, Anthropic, Google, OpenRouter).
 * Провайдер, модель и ключ задаются в админ-панели и хранятся в app_settings.
 * Запросы — обычный fetch к REST API провайдера, без SDK.
 */
import { z } from 'zod';
import { config } from '#src/config.js';
import { AppError } from '#src/lib/errors.js';
import * as settings from './settings.js';

const TIMEOUT = 60_000;

async function post(url, headers, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!response.ok) {
    console.error('[ai]', response.status, (await response.text()).slice(0, 300));
    throw new AppError('AI_FAILED', 502);
  }
  return response.json();
}

/** Адаптеры: (ключ, модель, system, messages, json?) → текст ответа. */
const providers = {
  async openai({ key, model, system, messages, json, baseUrl = 'https://api.openai.com/v1' }) {
    const data = await post(
      `${baseUrl}/chat/completions`,
      { authorization: `Bearer ${key}` },
      {
        model,
        messages: [{ role: 'system', content: system }, ...messages],
        ...(json ? { response_format: { type: 'json_object' } } : {}),
      },
    );
    return data.choices?.[0]?.message?.content ?? '';
  },

  openrouter(options) {
    return providers.openai({ ...options, baseUrl: 'https://openrouter.ai/api/v1' });
  },

  async anthropic({ key, model, system, messages }) {
    const data = await post(
      'https://api.anthropic.com/v1/messages',
      { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      { model, max_tokens: 2048, system, messages },
    );
    return (data.content ?? [])
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join('');
  },

  async google({ key, model, system, messages, json }) {
    const data = await post(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      { 'x-goog-api-key': key },
      {
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        })),
        ...(json ? { generationConfig: { responseMimeType: 'application/json' } } : {}),
      },
    );
    return (data.candidates?.[0]?.content?.parts ?? []).map((part) => part.text ?? '').join('');
  },
};

async function complete({ system, messages, json = false }) {
  const s = await settings.get();
  if (!s?.ai_key) throw new AppError('AI_UNAVAILABLE', 503);
  const adapter = providers[s.ai_provider] ?? providers.openai;
  return adapter({ key: s.ai_key, model: s.ai_model, system, messages, json });
}

/** Ответ в свободной форме — для чата с AI-коучем. */
/** Демо-режим: ключа AI нет, но DEMO_DATA=true — отвечаем заготовкой вызывающего кода. */
async function demoAvailable() {
  if (!config.demoData) return false;
  const s = await settings.get();
  return !s?.ai_key;
}

/**
 * @param {object} [options]
 * @param {() => string} [options.demo] ответ в демо-режиме
 */
export async function chat(system, messages, { demo } = {}) {
  if (demo && (await demoAvailable())) return demo();
  const text = (await complete({ system, messages })).trim();
  if (!text) throw new AppError('AI_FAILED', 502);
  return text;
}

/**
 * Ответ строго по схеме Zod. Схема передаётся модели как JSON Schema,
 * а ответ проверяется — некорректный JSON превращается в понятную ошибку.
 */
/**
 * @param {object} [options]
 * @param {() => object} [options.demo] данные в демо-режиме (проверяются той же схемой)
 */
export async function object(schema, system, prompt, { demo } = {}) {
  if (demo && (await demoAvailable())) return schema.parse(demo());
  const jsonSchema = JSON.stringify(z.toJSONSchema(schema));
  const text = await complete({
    system: `${system}\n\nОтветь только JSON-объектом без пояснений, строго по схеме:\n${jsonSchema}`,
    messages: [{ role: 'user', content: prompt }],
    json: true,
  });

  // Некоторые модели оборачивают JSON в ```json … ``` — вырезаем объект
  const raw = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  try {
    return schema.parse(JSON.parse(raw));
  } catch {
    console.error('[ai] ответ не по схеме:', text.slice(0, 300));
    throw new AppError('AI_FAILED', 502);
  }
}
