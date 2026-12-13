-- Who writes a factory delivery is a permission of its own («إرسال توريدات المصنع»), apart from the production orders:
-- given once to the factory and the manager roles; the warehouse supervisor confirms with «receive». The admin may change it.
UPDATE roles SET perms = JSON_ARRAY_APPEND(perms, '$', 'fdsend') WHERE id IN ('factory', 'manager') AND JSON_VALID(perms) AND perms NOT LIKE '%"fdsend"%';
