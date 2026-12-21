-- «افتكرني على الجهاز ده» at sign-in: one row per browser that asked to stay signed in (login_devices.id).
-- The browser holds a random token in an HttpOnly cookie; only its SHA-256 is kept here. The password is never stored anywhere.
-- The token is replaced each time it is used; the one before it is taken for a minute more (several tabs opening together).
CREATE TABLE login_remember (
  device_id  VARCHAR(40) NOT NULL PRIMARY KEY,
  user_id    VARCHAR(32) NOT NULL,
  hash       CHAR(64)    NOT NULL,
  prev_hash  CHAR(64)    NULL,
  rotated_at DATETIME    NOT NULL,
  pw_version INT         NOT NULL,
  csrf       CHAR(48)    NOT NULL,
  expires_at DATETIME    NOT NULL,
  until_at   DATETIME    NOT NULL,
  KEY ix_login_remember_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
