/**
 * Реестр платёжных провайдеров. Активный выбирается переменной PAYMENT_PROVIDER.
 *
 * Как подключить настоящую оплату:
 *  1. Создать файл ./<name>-provider.js с объектом того же вида, что testProvider:
 *       createCheckout({ payment, user, plan }) → { url, providerRef }
 *       parseWebhook(req) → { eventId, providerRef, status: 'paid' | 'failed' } | null
 *     В parseWebhook обязательно проверять подпись уведомления (req.body — сырой Buffer);
 *     eventId — id события у провайдера, по нему повторные уведомления отбрасываются.
 *  2. Добавить его в PROVIDERS ниже и в список PAYMENT_PROVIDER в src/config.js.
 *  3. В кабинете провайдера указать вебхук: {APP_URL}/billing/webhook/<name>
 * Остальная логика (продление Pro, история платежей) уже работает через services/billing.js.
 */
import { config } from '#src/config.js';
import { testProvider } from './test-provider.js';

const PROVIDERS = {
  test: testProvider,
};

export const activeProvider = () => PROVIDERS[config.paymentProvider];

export const getProvider = (id) => PROVIDERS[id] ?? null;
