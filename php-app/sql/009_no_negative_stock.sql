-- «الرصيد لا يسمح»: no stock place goes below zero any more. The warehouse fixes a shortage with a size swap, which now has its
-- own permission «swap» (a role with «count» keeps it: Permissions::can). Every role that ships with the scan gets it once here,
-- so the warehouse can open the size swap; the admin may take it away or give it in the roles table.
UPDATE roles SET perms = JSON_ARRAY_APPEND(perms, '$', 'swap') WHERE JSON_VALID(perms) AND perms LIKE '%"scan"%' AND perms NOT LIKE '%"swap"%';
-- The details of a refused upload (which variants are short and by how much) are for the admin and the manager role always
-- (Permissions::isManager), and for any role given «negdetail».
UPDATE roles SET perms = JSON_ARRAY_APPEND(perms, '$', 'negdetail') WHERE id = 'manager' AND JSON_VALID(perms) AND perms NOT LIKE '%"negdetail"%';
