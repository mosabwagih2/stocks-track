import { serverEdition } from '@/femini/data';
import { can, isAdminUser } from '@/femini/data/cpanel/ops';

/**
 * Collections (التحصيل), the warehouse day close (تقفيل اليوم) and the settlement sheets are the admin's alone: for anyone else
 * they do not exist, no page, no button, no file, no trace. The server never sends them the sheets (Snapshot.php,
 * SyncService::pull, FileStore) and refuses them a new one (Rules.php); this hides what would be left empty.
 */
export const seesCollections = () => !serverEdition || isAdminUser();

/**
 * Money (supply prices and every value made from them: stock value, shop supply in pounds, a stocktake's deficit in pounds)
 * is for whoever holds «money» (the admin always): the server sends no prices to anyone else (SyncService::pull), and the
 * app shows them pieces only, with no empty money figure left behind. The manager role has «money» (007_manager_money.sql).
 */
export const seesMoney = () => !serverEdition || can('money');

/** A customer return moves stock only once approved (Rules.php: RTN needs «retok»); the warehouse sorts it and sends it. */
export const approvesReturns = () => !serverEdition || can('retok');
