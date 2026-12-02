/**
 * Лендинг: каталог инструментов в шапке (как «Все курсы» у brunoyam),
 * мобильное меню и уведомление о cookie. Без библиотек.
 */

// ── Каталог «Инструменты» ──────────────────────────────────────────────────
// Открывается и закрывается только по нажатию на кнопку (наведение ничего не делает).
// Закрывается также по Esc и клику по затемнению. Внутри: наведение на направление
// переключает список справа, поле поиска фильтрует все инструменты.
const toggle = document.querySelector('[data-mega-toggle]');
const mega = document.querySelector('[data-mega]');
const backdrop = document.querySelector('[data-mega-backdrop]');

const isOpen = () => mega && !mega.hidden;

function setMega(open) {
  if (!mega) return;
  mega.hidden = !open;
  backdrop.hidden = !open;
  toggle.setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('mega-open', open);
}

if (toggle && mega) {
  toggle.addEventListener('click', () => setMega(!isOpen()));
  backdrop.addEventListener('click', () => setMega(false));

  const groups = mega.querySelectorAll('[data-mega-group]');
  const panels = mega.querySelectorAll('[data-mega-panel]');
  const results = mega.querySelector('[data-mega-results]');
  const search = mega.querySelector('[data-mega-search]');

  const showGroup = (id) => {
    if (search.value.trim()) return; // во время поиска показываем результаты
    groups.forEach((g) => {
      const active = g.dataset.megaGroup === id;
      g.classList.toggle('is-active', active);
      g.setAttribute('aria-selected', String(active));
    });
    panels.forEach((p) => (p.hidden = p.dataset.megaPanel !== id));
    results.hidden = true;
  };

  groups.forEach((g) => {
    g.addEventListener('mouseenter', () => showGroup(g.dataset.megaGroup));
    g.addEventListener('focus', () => showGroup(g.dataset.megaGroup));
    g.addEventListener('click', () => showGroup(g.dataset.megaGroup));
  });

  // Поиск по названию и описанию инструмента
  search.addEventListener('input', () => {
    const query = search.value.trim().toLowerCase();
    if (!query) {
      const active = mega.querySelector('.mega__group.is-active');
      search.value = '';
      showGroup(active?.dataset.megaGroup ?? groups[0].dataset.megaGroup);
      return;
    }
    panels.forEach((p) => (p.hidden = true));
    results.hidden = false;
    let found = 0;
    results.querySelectorAll('[data-mega-result]').forEach((item) => {
      const match = item.dataset.megaResult.includes(query);
      item.hidden = !match;
      if (match) found++;
    });
    results.querySelector('[data-mega-empty]').hidden = found > 0;
  });
}

// ── Мобильное меню ─────────────────────────────────────────────────────────
const burger = document.querySelector('[data-menu-toggle]');
burger?.addEventListener('click', () => {
  const open = document.body.classList.toggle('menu-open');
  burger.setAttribute('aria-expanded', String(open));
  burger.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
});

// Клик мимо открытого меню закрывает его
document.addEventListener('click', (event) => {
  if (!document.body.classList.contains('menu-open')) return;
  if (event.target.closest('#site-nav, [data-menu-toggle]')) return;
  burger?.click();
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (isOpen()) {
    setMega(false);
    toggle.focus();
  }
  if (document.body.classList.contains('menu-open')) burger?.click();
});

// ── Уведомление о cookie (только необходимые cookie — просто сообщаем) ─────
const note = document.querySelector('[data-cookie]');
if (note && localStorage.getItem('cookie-note') !== 'ok') note.hidden = false;
document.querySelector('[data-cookie-ok]')?.addEventListener('click', () => {
  localStorage.setItem('cookie-note', 'ok');
  note.hidden = true;
});
