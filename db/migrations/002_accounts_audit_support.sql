-- ============================================================
-- 002: аккаунты (подтверждение почты, сброс пароля, согласие с офертой),
--      журнал действий, обращения в поддержку, идемпотентность вебхуков.
-- ============================================================

-- ── Пользователи: новые поля ────────────────────────────────
ALTER TABLE users
  ADD COLUMN email_verified_at timestamptz,
  ADD COLUMN terms_accepted_at timestamptz,
  ADD COLUMN last_login_at     timestamptz,
  ADD COLUMN updated_at        timestamptz NOT NULL DEFAULT now(),
  ADD CONSTRAINT users_email_lowercase CHECK (email = lower(email)),
  ADD CONSTRAINT users_name_length CHECK (char_length(name) BETWEEN 1 AND 100);

-- Пользователи Google уже подтвердили почту у Google
UPDATE users SET email_verified_at = created_at WHERE google_id IS NOT NULL;

-- ── Автообновление updated_at ───────────────────────────────
CREATE FUNCTION touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

CREATE TRIGGER users_touch BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER subscriptions_touch BEFORE UPDATE ON subscriptions
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ── Одноразовые токены: подтверждение почты и сброс пароля ──
-- В базе хранится только SHA-256 токена: утечка базы не даёт войти по ссылкам из писем.
CREATE TABLE auth_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  purpose    text NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_tokens_user_idx ON auth_tokens (user_id, purpose);

-- ── Журнал действий (вход, смена пароля, оплата, действия админа) ──
CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  actor_id    uuid REFERENCES users (id) ON DELETE SET NULL,  -- кто сделал
  action      text NOT NULL,                                  -- auth.login, admin.grant_pro, …
  target_type text,
  target_id   text,
  meta        jsonb NOT NULL DEFAULT '{}',
  ip          inet,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_created_idx ON audit_log (created_at DESC);
CREATE INDEX audit_log_actor_idx ON audit_log (actor_id, created_at DESC);

-- ── Обращения с формы «Контакты» ────────────────────────────
CREATE TABLE support_messages (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid REFERENCES users (id) ON DELETE SET NULL,
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  email      text NOT NULL,
  topic      text NOT NULL CHECK (topic IN ('question', 'billing', 'bug', 'partnership', 'legal')),
  message    text NOT NULL CHECK (char_length(message) BETWEEN 10 AND 5000),
  status     text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'answered', 'closed')),
  ip         inet,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_messages_status_idx ON support_messages (status, created_at DESC);

-- ── Вебхуки: каждое событие провайдера обрабатывается один раз ──
CREATE TABLE webhook_events (
  provider    text NOT NULL,
  event_id    text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, event_id)
);

-- ── Платежи: причина отказа и время возврата ────────────────
ALTER TABLE payments
  ADD COLUMN failure_reason text,
  ADD COLUMN refunded_at    timestamptz;

-- ── Сессии: быстрый выход со всех устройств по id пользователя ──
CREATE INDEX sessions_user_idx ON sessions ((sess ->> 'userId'));

-- ── Проекты и чат: ограничения на размер данных ─────────────
ALTER TABLE projects
  ADD CONSTRAINT projects_title_length CHECK (char_length(title) BETWEEN 1 AND 120),
  ADD CONSTRAINT projects_tool_known CHECK (tool IN ('niches', 'outliers', 'keywords', 'competitors', 'optimizer'));
ALTER TABLE coach_messages
  ADD CONSTRAINT coach_messages_length CHECK (char_length(content) <= 20000);
