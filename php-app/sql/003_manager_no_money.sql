-- The manager role («مدير») does not see money: no supply prices, no values. It was created with every permission of the
-- list on 2026-12-12; this takes «money» away once (later the admin may give it back in the roles table).
UPDATE roles SET perms = REPLACE(REPLACE(perms, '"money",', ''), ',"money"', '') WHERE id = 'manager';
