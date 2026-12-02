/**
 * Ошибки приложения. Каждая ошибка несёт код и HTTP-статус,
 * а текст для пользователя берётся из словаря MESSAGES.
 */

export const MESSAGES = {
  REQUEST_FAILED: 'Не удалось выполнить запрос. Попробуйте ещё раз.',
  VALIDATION: 'Проверьте заполнение полей.',
  NOT_FOUND: 'Страница не найдена.',
  FORBIDDEN: 'Недостаточно прав.',
  CSRF: 'Сессия устарела. Обновите страницу и повторите.',
  TOO_MANY_REQUESTS: 'Слишком много попыток. Подождите немного и попробуйте снова.',
  UNAUTHORIZED: 'Войдите в аккаунт, чтобы продолжить.',

  AUTH_FAILED: 'Неверная почта или пароль.',
  WRONG_PASSWORD: 'Текущий пароль указан неверно.',
  ACCOUNT_BLOCKED: 'Аккаунт заблокирован. Напишите в поддержку.',
  EMAIL_TAKEN: 'Аккаунт с такой почтой уже есть.',
  GOOGLE_FAILED: 'Не удалось войти через Google.',

  YOUTUBE_UNAVAILABLE: 'Поиск по YouTube не настроен: добавьте YOUTUBE_API_KEY в .env.',
  YOUTUBE_QUOTA: 'Дневная квота YouTube API исчерпана. Попробуйте завтра.',
  YOUTUBE_FAILED: 'YouTube не ответил. Попробуйте через минуту.',
  CHANNEL_REFERENCE: 'Укажите ссылку на канал, @handle или ID вида UC…',
  CHANNEL_NOT_FOUND: 'Канал не найден.',
  CHANNEL_REQUIRED: 'Сначала подключите свой канал в настройках.',

  AI_UNAVAILABLE: 'AI не настроен: администратор должен указать ключ в админ-панели.',
  AI_FAILED: 'AI не смог ответить. Попробуйте ещё раз.',

  LIMIT_REACHED: 'Дневной лимит бесплатного тарифа исчерпан.',
  PRO_REQUIRED: 'Эта функция доступна на тарифе Pro.',
  PROJECT_LIMIT: 'На бесплатном тарифе можно хранить до 10 проектов.',
  RESULT_EXPIRED: 'Результат устарел. Запустите поиск ещё раз и сохраните.',
  PAYMENT_FAILED: 'Платёж не прошёл.',
  PAYMENTS_DISABLED: 'Оплата скоро заработает. Напишите в поддержку — подключим Pro вручную.',
};

export class AppError extends Error {
  /**
   * @param {keyof typeof MESSAGES} code
   * @param {number} status HTTP-статус ответа
   */
  constructor(code, status = 400) {
    super(MESSAGES[code] ?? MESSAGES.REQUEST_FAILED);
    this.code = code;
    this.status = status;
  }
}

/** Ошибка «нужен Pro» — по ней показываем карточку с предложением апгрейда. */
export class UpgradeError extends AppError {
  constructor(code = 'PRO_REQUIRED') {
    super(code, 402);
  }
}
