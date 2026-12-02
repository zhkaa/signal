-- ============================================================
-- Signal: начальная схема базы данных
-- Новые изменения схемы — только новым файлом 002_*.sql,
-- уже применённые миграции не редактируем.
-- ============================================================

-- ── Пользователи ────────────────────────────────────────────
CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,               -- всегда в нижнем регистре
  name          text NOT NULL,
  password_hash text,                               -- NULL, если вход только через Google
  google_id     text UNIQUE,
  role          text NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  is_blocked    boolean NOT NULL DEFAULT false,
  channel_id    text,                               -- подключённый YouTube-канал (UC…)
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- ── Подписка Pro: одна строка на пользователя ───────────────
-- status = active   — продлевается автоматически
-- status = canceled — автопродление выключено, Pro работает до current_period_end
CREATE TABLE subscriptions (
  user_id            uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  plan               text NOT NULL DEFAULT 'pro',
  status             text NOT NULL CHECK (status IN ('active', 'canceled')),
  current_period_end timestamptz NOT NULL,
  provider           text NOT NULL,                 -- test | manual | stripe | …
  provider_ref       text,                          -- id подписки у платёжного провайдера
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

-- ── Платежи: история и защита от двойного зачисления ────────
CREATE TABLE payments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  plan         text NOT NULL,
  amount_cents integer NOT NULL CHECK (amount_cents >= 0),
  currency     text NOT NULL DEFAULT 'USD',
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'refunded')),
  provider     text NOT NULL,
  provider_ref text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  paid_at      timestamptz,
  UNIQUE (provider, provider_ref)
);
CREATE INDEX payments_user_idx ON payments (user_id, created_at DESC);

-- ── Счётчики использования для дневных лимитов тарифа ───────
CREATE TABLE usage_counters (
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  day     date NOT NULL,
  feature text NOT NULL,                            -- research | ai | coach
  count   integer NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day, feature)
);

-- ── Сохранённые результаты инструментов ─────────────────────
CREATE TABLE projects (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title      text NOT NULL,
  tool       text NOT NULL,                         -- niches | outliers | keywords | competitors | optimizer
  data       jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX projects_user_idx ON projects (user_id, created_at DESC);

-- ── Ежедневные снимки статистики канала (для «Целей») ───────
CREATE TABLE channel_snapshots (
  user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  channel_id  text NOT NULL,
  day         date NOT NULL,
  subscribers integer,
  views       bigint NOT NULL,
  videos      integer NOT NULL,
  PRIMARY KEY (user_id, channel_id, day)
);

-- ── История чата с AI-коучем ────────────────────────────────
CREATE TABLE coach_messages (
  id         bigserial PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('user', 'assistant')),
  content    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX coach_messages_user_idx ON coach_messages (user_id, id);

-- ── Контент от администратора ───────────────────────────────
CREATE TABLE news (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title      text NOT NULL,
  body       text NOT NULL,
  link       text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE announcements (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  text       text NOT NULL,
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ── Настройки сайта: ровно одна строка ──────────────────────
CREATE TABLE app_settings (
  id          integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  ai_provider text NOT NULL DEFAULT 'openai',
  ai_model    text NOT NULL DEFAULT 'gpt-4o-mini',
  ai_key      text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO app_settings (id) VALUES (1);

-- ── Кэш: ответы YouTube API, идеи дня, результаты для сохранения ──
CREATE TABLE cache (
  key        text PRIMARY KEY,
  data       jsonb NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX cache_expires_idx ON cache (expires_at);

-- ── Сессии (формат connect-pg-simple) ───────────────────────
CREATE TABLE sessions (
  sid    varchar NOT NULL PRIMARY KEY,
  sess   json NOT NULL,
  expire timestamp(6) NOT NULL
);
CREATE INDEX sessions_expire_idx ON sessions (expire);
