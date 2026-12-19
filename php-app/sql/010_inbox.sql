-- The inbox: sheets that arrived by themselves (the WhatsApp archiver posts every file sent in the Femini groups to
-- POST /api/inbox/hook). Nothing here moves stock: a pickup / scan / return is opened in its usual upload screen and
-- confirmed by a person; a settlement is recorded by the admin's own page (the app), never by the server.
-- slot: ops (pickup or scan, told apart by the file itself), returns, settle (the admin's only, like the settlements).
CREATE TABLE inbox (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  slot        VARCHAR(12)  NOT NULL,
  source      VARCHAR(16)  NOT NULL DEFAULT 'whatsapp',
  msg_id      VARCHAR(80)  NOT NULL,             -- the sender's message id: the same message never comes in twice
  group_jid   VARCHAR(64)  NOT NULL DEFAULT '',
  group_name  VARCHAR(120) NOT NULL DEFAULT '',
  sender      VARCHAR(120) NOT NULL DEFAULT '',
  caption     VARCHAR(500) NOT NULL DEFAULT '',
  sent_at     DATETIME     NULL,                 -- UTC
  file_id     BIGINT UNSIGNED NOT NULL,          -- files.id (kind 'inbox', owner_type 'inbox')
  file_name   VARCHAR(200) NOT NULL DEFAULT '',
  status      VARCHAR(10)  NOT NULL DEFAULT 'new',   -- new, busy (a page is recording it), done, dismissed
  result      VARCHAR(300) NOT NULL DEFAULT '',  -- what it became (e.g. "STL-0012", "P-41 · 38 أوردر") or why it was put aside
  done_by     VARCHAR(32)  NULL,
  done_at     DATETIME     NULL,
  created_at  DATETIME     NOT NULL,
  UNIQUE KEY ux_inbox_msg (source, msg_id),
  KEY ix_inbox_status (status, slot)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
