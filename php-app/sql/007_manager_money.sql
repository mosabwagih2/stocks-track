-- The manager role («مدير») sees money again (supply prices and every value made from them); collections and the day close
-- stay the admin's alone (they never depend on a permission). Done once; the admin may change it later in the roles table.
UPDATE roles SET perms = JSON_ARRAY_APPEND(perms, '$', 'money') WHERE id = 'manager' AND JSON_VALID(perms) AND perms NOT LIKE '%"money"%';
