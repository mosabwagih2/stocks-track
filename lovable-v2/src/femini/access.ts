import { serverEdition } from '@/femini/data';
import { isAdminUser } from '@/femini/data/cpanel/ops';

/**
 * Collections (التحصيل), the warehouse day close (تقفيل اليوم) and the settlement sheets are the admin's alone: for anyone else
 * they do not exist, no page, no button, no file, no trace. The server never sends them the sheets (Snapshot.php,
 * SyncService::pull, FileStore) and refuses them a new one (Rules.php); this hides what would be left empty.
 */
export const seesCollections = () => !serverEdition || isAdminUser();
