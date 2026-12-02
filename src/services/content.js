/**
 * Контент, который публикует администратор: новости ленты и объявления-баннеры.
 */
import { one, query } from '#src/db/pool.js';

// ── Новости ──────────────────────────────────────────────────

export const latestNews = (limit = 6) =>
  query('SELECT id, title, body, link, created_at FROM news ORDER BY created_at DESC LIMIT $1', [limit]);

export const addNews = ({ title, body, link }) =>
  query('INSERT INTO news (title, body, link) VALUES ($1, $2, $3)', [title, body, link || null]);

export const deleteNews = (id) => query('DELETE FROM news WHERE id = $1', [id]);

// ── Объявления ───────────────────────────────────────────────

/** Последнее активное объявление — показывается баннером в кабинете. */
export const activeAnnouncement = () =>
  one('SELECT id, text FROM announcements WHERE is_active ORDER BY created_at DESC LIMIT 1');

export const announcements = () =>
  query('SELECT id, text, is_active, created_at FROM announcements ORDER BY created_at DESC LIMIT 20');

export const addAnnouncement = (text) => query('INSERT INTO announcements (text) VALUES ($1)', [text]);

export const toggleAnnouncement = (id) =>
  query('UPDATE announcements SET is_active = NOT is_active WHERE id = $1', [id]);

export const deleteAnnouncement = (id) => query('DELETE FROM announcements WHERE id = $1', [id]);
