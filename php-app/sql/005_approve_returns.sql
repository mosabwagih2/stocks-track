-- «موافقة المرتجعات»: a customer return moves stock only once someone with this permission approves it. The manager role
-- gets it once here (the admin has every permission); the admin may give it to other roles in the roles table.
UPDATE roles SET perms = JSON_ARRAY_APPEND(perms, '$', 'retok') WHERE id = 'manager' AND JSON_VALID(perms) AND perms NOT LIKE '%"retok"%';
