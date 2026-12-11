-- Fémini Stock · operations features (v2): activity log, order tickets, notifications (in-app, Telegram, phone),
-- attendance with fingerprint / Face ID, and AI-assistant access keys. New tables only: nothing in v1 changes.
-- None of these tables is part of the stock sync (pull/push): they have their own endpoints.

-- Server-only settings and state (never sent to browsers as a whole): Telegram link codes, the phone-notification
-- key pair, attendance settings, alert state, the last backup. Not the synced `meta` table on purpose.
CREATE TABLE server_kv (
  k          VARCHAR(64) NOT NULL PRIMARY KEY,
  v          LONGTEXT    NOT NULL,
  updated_at DATETIME    NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per opening of the app (or return after 30 idle minutes): when, how long it was really used, from which device, what was done.
CREATE TABLE activity_sessions (
  sid        VARCHAR(40)  NOT NULL PRIMARY KEY,
  user_id    VARCHAR(32)  NOT NULL,
  started_at DATETIME     NOT NULL,
  last_at    DATETIME     NOT NULL,
  active_sec INT UNSIGNED NOT NULL DEFAULT 0,
  device     VARCHAR(120) NOT NULL DEFAULT '',
  ip         VARCHAR(45)  NOT NULL DEFAULT '',
  events     LONGTEXT     NOT NULL,            -- JSON [[iso, label], ...], capped
  KEY ix_act_user (user_id, started_at),
  KEY ix_act_start (started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tickets on order problems: a return, a shipping problem, a lost piece ... Order codes only, never customer names or phones.
CREATE TABLE tickets (
  id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  no         VARCHAR(16)  NOT NULL,            -- TKT-0001
  type       VARCHAR(16)  NOT NULL,
  status     VARCHAR(8)   NOT NULL,            -- open, closed
  title      VARCHAR(200) NOT NULL,
  refs       VARCHAR(500) NOT NULL DEFAULT '', -- order codes / waybills, space separated, upper-cased
  follow     VARCHAR(24)  NOT NULL DEFAULT '',
  outcome    VARCHAR(24)  NULL,
  opened_by  VARCHAR(32)  NOT NULL,
  owner_id   VARCHAR(32)  NOT NULL,            -- who follows it
  created_at DATETIME     NOT NULL,
  updated_at DATETIME     NOT NULL,
  closed_at  DATETIME     NULL,
  payload    LONGTEXT     NOT NULL,            -- JSON {timeline:[{t,by,kind,text,files}], note}
  UNIQUE KEY uq_tickets_no (no),
  KEY ix_tickets_status (status, updated_at),
  KEY ix_tickets_owner (owner_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Notifications for accounts (the bell), also sent to Telegram and to phones.
CREATE TABLE notices (
  id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id    VARCHAR(32)  NOT NULL,
  kind       VARCHAR(24)  NOT NULL,
  title      VARCHAR(200) NOT NULL,
  body       VARCHAR(600) NOT NULL DEFAULT '',
  url        VARCHAR(200) NOT NULL DEFAULT '',
  dedupe     VARCHAR(80)  NULL,                -- the same alert is not repeated for the same account
  created_at DATETIME     NOT NULL,
  seen_at    DATETIME     NULL,
  sent_at    DATETIME     NULL,                -- delivered to Telegram / phones (or nothing to deliver to)
  UNIQUE KEY uq_notices_dedupe (user_id, dedupe),
  KEY ix_notices_user (user_id, id),
  KEY ix_notices_unsent (sent_at, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE telegram_links (
  user_id   VARCHAR(32) NOT NULL PRIMARY KEY,
  chat_id   VARCHAR(32) NOT NULL,
  tg_name   VARCHAR(80) NOT NULL DEFAULT '',
  linked_at DATETIME    NOT NULL,
  UNIQUE KEY uq_tg_chat (chat_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE push_subs (
  id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id    VARCHAR(32)  NOT NULL,
  ep_hash    CHAR(64)     NOT NULL,
  endpoint   TEXT         NOT NULL,
  p256dh     VARCHAR(200) NOT NULL,
  auth       VARCHAR(64)  NOT NULL,
  device     VARCHAR(120) NOT NULL DEFAULT '',
  created_at DATETIME     NOT NULL,
  UNIQUE KEY uq_push_ep (ep_hash),
  KEY ix_push_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Attendance: one row per person per Cairo day. Times are UTC.
CREATE TABLE attendance (
  id        BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id   VARCHAR(32)  NOT NULL,
  day       DATE         NOT NULL,
  in_at     DATETIME     NULL,
  out_at    DATETIME     NULL,
  in_bio    TINYINT(1)   NOT NULL DEFAULT 0,
  out_bio   TINYINT(1)   NOT NULL DEFAULT 0,
  plan      VARCHAR(40)  NOT NULL DEFAULT '',  -- the hours that applied that day, e.g. "10:00-18:00"
  late_min  INT          NOT NULL DEFAULT 0,
  early_min INT          NOT NULL DEFAULT 0,
  note      VARCHAR(300) NOT NULL DEFAULT '',
  log       LONGTEXT     NOT NULL,             -- JSON trail of corrections
  UNIQUE KEY uq_att_day (user_id, day),
  KEY ix_att_day (day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Fingerprint / Face ID (WebAuthn passkeys): the public key of each person's registered phone.
CREATE TABLE webauthn_creds (
  cred_id    VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,  -- base64url
  user_id    VARCHAR(32)  NOT NULL,
  public_key TEXT         NOT NULL,              -- SPKI, PEM
  alg        INT          NOT NULL,
  sign_count BIGINT UNSIGNED NOT NULL DEFAULT 0,
  device     VARCHAR(120) NOT NULL DEFAULT '',
  created_at DATETIME     NOT NULL,
  last_at    DATETIME     NULL,              -- last check in / out with it
  KEY ix_wa_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- AI assistants (Claude, ChatGPT ...): read-only keys. Only the SHA-256 of a key is kept.
CREATE TABLE ai_keys (
  id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id    VARCHAR(32)  NOT NULL,
  key_hash   CHAR(64)     NOT NULL,
  label      VARCHAR(80)  NOT NULL DEFAULT '',
  created_at DATETIME     NOT NULL,
  last_at    DATETIME     NULL,
  revoked_at DATETIME     NULL,
  UNIQUE KEY uq_ai_hash (key_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
