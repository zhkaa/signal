/**
 * Небольшие улучшения интерфейса поверх htmx. Всё через data-атрибуты и делегирование
 * событий, поэтому работает и для фрагментов, подгруженных htmx позже.
 * Inline-скриптов нет: CSP разрешает только файлы с нашего домена.
 *
 *  data-copy="текст"            — скопировать текст в буфер обмена
 *  data-fill="#id" data-value   — подставить значение в поле
 *  data-toggle-sidebar          — открыть/закрыть меню на мобильных
 *  data-toggle-password="id"    — показать/скрыть пароль в поле с этим id
 *  data-open-dialog="#id"       — открыть <dialog>; data-close-dialog — закрыть
 *  data-reset-on-success        — очистить форму после успешного htmx-запроса
 *  data-submit-on-enter         — Enter в textarea отправляет форму (Shift+Enter — новая строка)
 *  data-confirm-word="слово"    — кнопка формы активна, только когда в поле введено это слово
 */

const ACTIONS =
  '[data-copy], [data-fill], [data-toggle-sidebar], [data-toggle-password], [data-open-dialog], [data-close-dialog]';

function setSidebar(open) {
  document.body.classList.toggle('sidebar-open', open);
  const toggle = document.querySelector('[data-toggle-sidebar]');
  if (toggle) {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
  }
}

document.addEventListener('click', async (event) => {
  const target = event.target.closest(ACTIONS);
  if (!target) return;

  if (target.dataset.copy !== undefined) {
    try {
      await navigator.clipboard.writeText(target.dataset.copy);
      target.classList.add('is-copied');
      setTimeout(() => target.classList.remove('is-copied'), 1200);
    } catch {
      /* буфер обмена недоступен (http или запрет браузера) — молча пропускаем */
    }
  }

  if (target.dataset.fill) {
    const input = document.querySelector(target.dataset.fill);
    if (input) {
      input.value = target.dataset.value;
      input.focus();
      input.scrollIntoView({ block: 'center' });
    }
  }

  if (target.hasAttribute('data-toggle-sidebar')) {
    setSidebar(!document.body.classList.contains('sidebar-open'));
  }

  if (target.dataset.togglePassword) {
    const input = document.getElementById(target.dataset.togglePassword);
    if (input) {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      target.setAttribute('aria-pressed', String(show));
      target.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
    }
  }

  if (target.dataset.openDialog) document.querySelector(target.dataset.openDialog)?.showModal();

  if (target.hasAttribute('data-close-dialog')) target.closest('dialog')?.close();
});

// Escape закрывает мобильное меню
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && document.body.classList.contains('sidebar-open')) setSidebar(false);
});

// После перехода по ссылке мобильное меню закрывается
document.addEventListener('htmx:afterSettle', () => setSidebar(false));

// Сброс формы после успешной отправки и прокрутка чата
document.addEventListener('htmx:afterRequest', (event) => {
  const form = event.detail.elt.closest?.('form[data-reset-on-success]');
  if (form && event.detail.successful) form.reset();

  const chat = document.getElementById('chat');
  if (chat && event.detail.target === chat) chat.scrollTop = chat.scrollHeight;
});

// Enter отправляет, Shift+Enter переносит строку
document.addEventListener('keydown', (event) => {
  const field = event.target.closest?.('textarea[data-submit-on-enter]');
  if (field && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    field.form.requestSubmit();
  }
});

// Кнопка подтверждения опасного действия: активна только после ввода нужного слова
document.addEventListener('input', (event) => {
  const field = event.target.closest?.('[data-confirm-word]');
  if (!field) return;
  const button = field.form?.querySelector('[data-confirm-target]');
  if (button) button.disabled = field.value.trim().toLowerCase() !== field.dataset.confirmWord;
});

// Прокрутить чат вниз при открытии страницы
document.addEventListener('htmx:load', () => {
  const chat = document.getElementById('chat');
  if (chat) chat.scrollTop = chat.scrollHeight;
});
