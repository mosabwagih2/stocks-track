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
 * The size swap (SWP): the admin / a manager and the warehouse (with «swap» or «count») each send a request, and the other
 * side approves it: the warehouse approves the manager's, the manager the warehouse's (Rules.php checkSwapDoc).
 */
export const canSwap = () => !serverEdition || isManagerUser() || can('swap') || can('count');
/** Which side of a size-swap request the user is on. */
export const swapSide = (): 'mgr' | 'wh' => (isManagerUser() ? 'mgr' : 'wh');
/** Size swaps need the other side's approval on the server; the local edition (one user) records them at once. */
export const swapNeedsApproval = () => serverEdition;

/** The size-swap button on a scan upload refused for «الرصيد لا يسمح» (OrderSheets `UploadSheet`). */
export const swapsFromScan = canSwap;

/**
 * The factory (المصنع / MRP, domain/factory.ts) needs «mrp» («صفحة التصنيع»): the admin has it, and whoever the admin gives it
 * to; no role has it by default. Without it the factory does not exist (no menu, no pages, and the server never sends its
 * data). Rules.php / SyncService.php check the same.
 */
export const seesFactory = () => !serverEdition || can('mrp');
export const runsFactory = seesFactory;
export const seesFactoryMoney = seesFactory;
export const takesPayments = seesFactory;

/** the stocktake (CNT) */
export const canCount = () => !serverEdition || can('count');

/** A shop supply is confirmed by somebody else than whoever recorded it: «توريد للمحل», a manager or the admin (Rules::checkShopDelivery). */
export const confirmsShopSupply = (by: string, me: string) => !serverEdition || ((can('ship') || isManagerUser()) && by !== me);

/** The planner (التخطيط): what to make and what is over; the admin's and the managers'. It only reads what they already see. */
export const seesPlanner = () => !serverEdition || isManagerUser();

/** The activity log (سجل النشاط, a tab of the ledger): who opened the app and what they did; the admin's and whoever holds «team». */
export const seesActivity = () => serverEdition && can('team');
