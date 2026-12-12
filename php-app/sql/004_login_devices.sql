-- Every signed-in browser of every account (one row per sign-in): Settings › users lists them, and a manager can sign any
-- of them out. The session cookie holds the row's id; a row that is ended signs that browser out on its next request.
CREATE TABLE login_devices (
  id         VARCHAR(40)  NOT NULL PRIMARY KEY,
  user_id    VARCHAR(32)  NOT NULL,
  device     VARCHAR(120) NOT NULL,
  ip         VARCHAR(45)  NOT NULL,
  created_at DATETIME     NOT NULL,
  last_seen  DATETIME     NOT NULL,
  ended_at   DATETIME     NULL,
  ended_by   VARCHAR(80)  NULL,
  KEY ix_login_devices_user (user_id, ended_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
