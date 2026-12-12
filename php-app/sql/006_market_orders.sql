-- Every Amazon / noon order the sales sheet ever showed, kept for good (the sheet itself only holds recent ones), with what
-- changed and when: each refresh of the sheet (every 10 minutes) compares it and writes the change into `events`.
-- Customer data (names, addresses, phones, e-mails) is never stored.
CREATE TABLE mk_orders (
  ch          VARCHAR(8)   NOT NULL,
  order_id    VARCHAR(80)  NOT NULL,
  ordered_on  DATE         NULL,
  status      VARCHAR(200) NOT NULL DEFAULT '',
  hash        CHAR(40)     NOT NULL,
  payload     MEDIUMTEXT   NOT NULL,
  events      MEDIUMTEXT   NOT NULL,
  first_seen  DATETIME     NOT NULL,
  last_change DATETIME     NOT NULL,
  PRIMARY KEY (ch, order_id),
  KEY ix_mk_orders_day (ordered_on),
  KEY ix_mk_orders_change (last_change)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
