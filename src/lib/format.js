/**
 * Форматирование чисел и дат для шаблонов (подключаются как фильтры Nunjucks).
 */

const LOCALE = 'ru-RU';
const TIME_ZONE = 'Asia/Almaty';

const compact = new Intl.NumberFormat(LOCALE, { notation: 'compact', maximumFractionDigits: 1 });
const grouped = new Intl.NumberFormat(LOCALE);
const shortDate = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', timeZone: TIME_ZONE });
const longDate = new Intl.DateTimeFormat(LOCALE, {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: TIME_ZONE,
});

/** 15300 → «15,3 тыс.» */
export const num = (value) => (value == null ? '—' : compact.format(value));

/** 15300 → «15 300» */
export const full = (value) => (value == null ? '—' : grouped.format(value));

/** Дата → «12 мар.» */
export const date = (value) => (value ? shortDate.format(new Date(value)) : '—');

/** Дата → «12 марта 2026 г.» */
export const longdate = (value) => (value ? longDate.format(new Date(value)) : '—');

/** 2499 центов → «$24.99» */
export const money = (cents, currency = 'USD') =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);

/** Дата → «3 дн. назад» */
export function ago(value) {
  if (!value) return '—';
  const days = Math.floor((Date.now() - new Date(value).getTime()) / 86_400_000);
  if (days <= 0) return 'сегодня';
  if (days < 30) return `${days} дн. назад`;
  if (days < 365) return `${Math.floor(days / 30)} мес. назад`;
  return `${Math.floor(days / 365)} г. назад`;
}

/** Высота столбика графика в процентах от максимума (минимум 4%). */
export function bar(value, values) {
  const max = Math.max(1, ...values);
  return `${Math.max(4, Math.round((value / max) * 100))}%`;
}

/** Склонение: plural(3, ['видео', 'видео', 'видео']) */
export function plural(n, [one, few, many]) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

/** Доля в процентах от цели, не больше 100: percent(250, 1000) → 25 */
export const percent = (value, target) => (target ? Math.min(100, Math.round((value / target) * 1000) / 10) : 0);
