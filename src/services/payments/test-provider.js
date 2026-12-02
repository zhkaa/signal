/**
 * Тестовый платёжный провайдер: деньги не списываются.
 * Ведёт на страницу /billing/test-checkout/:id, где оплату можно
 * подтвердить или отклонить одной кнопкой. Только для разработки.
 *
 * Реальный провайдер (Stripe, Paddle, CloudPayments…) должен реализовать
 * тот же интерфейс — см. ./index.js.
 */
export const testProvider = {
  id: 'test',

  /** Создать сессию оплаты и вернуть адрес, куда перенаправить пользователя. */
  async createCheckout({ payment }) {
    return { url: `/billing/test-checkout/${payment.id}`, providerRef: `test_${payment.id}` };
  },

  /** Разобрать уведомление провайдера. У тестового провайдера уведомлений нет. */
  async parseWebhook() {
    return null;
  },
};
