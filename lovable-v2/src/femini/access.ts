import { serverEdition } from '@/femini/data';
import { can, isAdminUser, isManagerUser } from '@/femini/data/cpanel/ops';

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

/**
 * «الرصيد لا يسمح»: no stock place ever goes below zero (ledger.ts `shortfalls`, SyncService.php). When an upload or an
 * Amazon / noon line is refused for it, the admin, a manager (role «مدير») and whoever holds «negdetail» see WHICH variants
 * are short and by how much; anyone else sees only that the stock does not allow it, and the way to the size swap.
 */
export const seesShortDetail = () => !serverEdition || isManagerUser() || can('negdetail');

/**
 * The size swap (SWP) is the admin's / a manager's alone, whatever «swap» or «count» a user holds (Rules.php checkMove /
 * checkDoc refuse anyone else). Everyone sees which variants block a scan upload; the warehouse tells the manager.
 */
export const canSwap = () => !serverEdition || isManagerUser();

/** The size-swap button on a scan upload refused for «الرصيد لا يسمح» (OrderSheets `UploadSheet`). */
export const swapsFromScan = canSwap;

/** the stocktake (CNT) */
export const canCount = () => !serverEdition || can('count');
