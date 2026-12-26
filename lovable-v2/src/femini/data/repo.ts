import type { Loc, OpDraft, Snapshot, SupplyRule } from '@/femini/domain/types';
import type { ParsedOrder } from '@/femini/domain/pickup';

export interface ShipResult { doc: string; shipped: number; pieces: number; negative: { sku: string; ready: number }[] }

/** Everything the UI can do. Two implementations: Supabase (RPC functions) and an in-browser demo. */
export interface Repo {
  readonly mode: 'supabase' | 'memory' | 'server';
  snapshot(): Promise<Snapshot>;
  importPickup(i: { label: string; date: string; channel: string; source: string; orders: ParsedOrder[]; file?: File | null }): Promise<{ pickup: string; imported: number; duplicates: number }>;
  /** `date`: the day the orders left (defaults to today; any past day that is not closed, for a forgotten upload) */
  shipOrders(i: { refs: string[]; employee: string; source: string; file?: File | null; date?: string }): Promise<ShipResult>;
  reverseShipment(doc: string): Promise<void>;
  /** opens a confirmed customer return for editing: undoes it and gives back a draft with what it held */
  reopenReturn(doc: string): Promise<{ draft: string }>;
  receiveStock(i: { lines: { sku: string; qty: number }[]; date: string; ref: string; declared: number; photo: File }): Promise<{ doc: string; pieces: number }>;
  /** undoes a receipt recorded by mistake (reverse moves on its own day); the document stays, marked reversed */
  reverseReceive(doc: string): Promise<{ pieces: number }>;
  moveState(i: { lines: { sku: string; qty: number }[]; from: Loc; to: Loc; reason: string }): Promise<{ doc: string; pieces: number }>;
  /** any stock operation (RCV, RTN, SHP, CLN, FSD, FRC, CNT, LOS); rules in domain/ops.ts */
  postOp(i: { type: import('@/femini/domain/ops').OpType; date: string; hdr: import('@/femini/domain/ops').OpHdr; lines: import('@/femini/domain/ops').OpLine[]; photo?: File | null; /** the sheets a customer return was made from: kept as the originals */ sheets?: File[] }): Promise<{ doc: string; pieces: number }>;
  /** shop delivery is confirmed only with the signed delivery-note photo */
  holdOut(i: { who: string; note: string; reason: import('@/femini/domain/holds').HoldReason; reasonText: string; lines: { sku: string; q: number }[]; photo: File | null }): Promise<string>;
  holdSettle(i: { no: string; ret: { sku: string; q: number; to: Loc }[]; off: { sku: string; q: number }[]; note: string; photo: File | null }): Promise<{ closed: boolean }>;
  /** somebody else than whoever recorded the supply says what reached the shop: all of it, what is in `got` (per item), or none (with a reason) */
  receiveShopSupply(i: { doc: string; kind: 'full' | 'partial' | 'none'; got?: Record<string, number>; note?: string; photo?: File | null }): Promise<{ status: 'full' | 'partial' | 'none'; pieces: number }>;
  /** a note under a shop supply, from whoever sent it or whoever receives it */
  noteShopSupply(doc: string, text: string): Promise<void>;
  saveDraft(d: Omit<OpDraft, 'id' | 'updatedAt'> & { id?: string }): Promise<string>;
  deleteDraft(id: string): Promise<void>;
  /** a sorted customer return, sent for approval (stock moves only once approved) */
  submitReturn(i: { id?: string; date: string; hdr: import('@/femini/domain/ops').OpHdr; lines: import('@/femini/domain/ops').OpLine[]; sheets?: File[]; note?: string }): Promise<string>;
  /** the approver: confirm it (dated today) or send it back to the warehouse with a reason */
  reviewReturn(i: { id: string; ok: boolean; note?: string }): Promise<{ doc: string; pieces: number } | null>;
  /** A size-swap request for the other side to approve (side: the sender's), and that side's answer. */
  submitSwap(i: { id?: string; date: string; hdr: import('@/femini/domain/ops').OpHdr; lines: import('@/femini/domain/ops').OpLine[]; note?: string; side: 'mgr' | 'wh' }): Promise<string>;
  reviewSwap(i: { id: string; ok: boolean; note?: string; side: 'mgr' | 'wh' }): Promise<{ doc: string; pieces: number } | null>;
  /**
   * The approver's answer on some orders of a return waiting for approval: approved (ok), they are confirmed today as their
   * own return; sent back, they become their own return for the warehouse to correct. The other orders stay waiting.
   */
  reviewReturnPart(i: { id: string; refs: string[]; ok: boolean; note?: string }): Promise<{ doc: string; pieces: number } | null>;
  noteReturn(id: string, text: string): Promise<void>;
  /** factory deliveries (توريدات المصنع): the factory writes what it sent; the warehouse answers it once */
  /** `draft`: send this saved draft (it becomes the delivery) */
  sendDelivery(i: { lines: { sku: string; q: number }[]; note?: string; draft?: string }): Promise<string>;
  /** save what is written so far as a draft everyone can carry on (a new one, or over `id`) */
  saveDeliveryDraft(i: { id?: string; lines: { sku: string; q: number }[]; note?: string }): Promise<string>;
  /** takes back a delivery that waits, or deletes a draft */
  deleteDelivery(id: string): Promise<void>;
  receiveDelivery(i: { id: string; kind: 'full' | 'partial' | 'none'; got?: Record<string, number>; note?: string; photo?: File | null }): Promise<{ status: import('@/femini/domain/delivery').DeliveryStatus; doc: string | null; pieces: number }>;
  /** the warehouse objects to a delivery it received: what really came and why; nothing moves until the factory agrees */
  askDeliveryFix(i: { id: string; got: Record<string, number>; note: string }): Promise<void>;
  /** the warehouse takes its objection back */
  dropDeliveryFix(id: string): Promise<void>;
  /** the factory's answer to the objection: agreed (the difference moves now) or refused, with the reason */
  answerDeliveryFix(i: { id: string; ok: boolean; note?: string }): Promise<{ doc: string | null; pieces: number }>;
  noteDelivery(id: string, text: string): Promise<void>;
  cancelOrder(i: { code: string; reason: string; returnStock: boolean; photo: File }): Promise<{ ref: string; returned: boolean }>;
  restoreOrder(ref: string): Promise<void>;
  supplyMove(i: { item: string; kind: 'rcv' | 'issue' | 'count'; qty: number; why: string }): Promise<{ id: number; delta: number; balance: number }>;
  undoSupplyMove(id: number): Promise<void>;
  /** a displayable URL for an attachment path, or null when the file is not available */
  photoUrl(path: string): Promise<string | null>;
  // ---- product images, catalog ----
  setModelImage(code: string, file: File | null): Promise<void>;
  catalogNewModel(i: { code: string; name: string; colors: string[]; sizes: string[]; minAlert: number; /** keep the code exactly as written (from a pickup) */ exact?: boolean; /** dots picked by hand, by colour name */ hex?: Record<string, string> }): Promise<{ model: string; skus: number }>;
  /** `newCode`: the model's code from now on, shown everywhere; its items' own codes, and so every move and order, stay as they are */
  catalogEditModel(i: { code: string; newCode?: string; name: string; add: { color: string; size: string }[]; remove: string[]; hex?: Record<string, string> }): Promise<{ added: number; removed: number; model: string }>;
  catalogRemoveModel(code: string): Promise<number>;
  catalogRestore(i: { model: string; sku?: string }): Promise<number>;
  /** links unmatched items of open orders to the catalog; returns how many items were linked */
  remapUnmapped(): Promise<number>;
  // ---- supplies administration ----
  supplySave(i: { id?: string; name: string; unit: string; pack: number; packName: string; minAlert: number; note: string; rule: SupplyRule; open: number }): Promise<string>;
  supplyArchive(id: string, archived: boolean): Promise<void>;
  // ---- pickup / shipment files ----
  /** `force`: admin date correction on a closed day (a pickup moves no stock) */
  pickupUpdate(i: { id: string; label: string; date: string; channel: string; force?: boolean }): Promise<void>;
  /** admin: move a scan sheet to its real day (reversed and recorded again on that day, in one save) */
  redateShipment(doc: string, date: string): Promise<{ doc: string; orders: number }>;
  pickupDelete(id: string): Promise<number>;
  /** the channel's settlement sheet: which shipped orders were collected (the money came), and the amounts */
  importSettlement(i: { settle: Omit<import('@/femini/domain/settle').Settlement, 'id' | 'source' | 'at' | 'by'>; source: string; file?: File | null }): Promise<{ id: string; collected: number; returned: number; due: number }>;
  deleteSettlement(id: string): Promise<void>;
  /** confirms (or changes) what an Amazon / noon code is made of; a change applies to orders from today */
  saveRecipe(i: { ch: import('@/femini/domain/market').Channel; family: string; lines: import('@/femini/domain/market').RecipeLine[]; againstTitle?: boolean }): Promise<'new' | 'changed'>;
  /** free-size models: a free-size variant gets a code the server can move (while unused), and open orders' sized lines of
   * that model + colour go on it */
  fixFreeSize(i: { catalog: boolean; orders: boolean }): Promise<{ renamed: number; orders: number }>;
  /** the factory (المصنع / MRP): one command on its state (domain/factory.ts applyFac); returns the id it made, if any */
  factory(cmd: import('@/femini/domain/factory').FacCmd): Promise<string | undefined>;
  /** the day's production order, made by the system (or made again while the factory has not started it) */
  saveMfg(o: import('@/femini/domain/mfg').MfgOrder): Promise<'new' | 'remade'>;
  /** the factory's state of a production order (started / closed) */
  setMfgStatus(id: string, status: import('@/femini/domain/mfg').MfgStatus): Promise<void>;
  /** a note on a production order (the factory or the warehouse) */
  addMfgNote(id: string, text: string): Promise<void>;
  /** takes back the last confirmation or change of a code */
  undoRecipe(id: string): Promise<void>;
  /** Amazon / noon lines the sales sheet says left: out of READY to the channel, once per line (null when nothing was new) */
  postMarketShip(i: { ch: import('@/femini/domain/market').Channel; items: { id: string; order: string; item: string; code: string; date: string; qty: number; pieces: import('@/femini/domain/market').PieceQty[] }[] }): Promise<{ doc: string; lines: number; pieces: number; waiting?: number } | null>;
  /** a line that waited («الرصيد لا يسمح»): taken out now, by hand, once the employee fixed the stock */
  confirmMarketWaiting(i: { id: string }): Promise<{ doc: string; pieces: number }>;
  /** a marketplace return that arrived: the pieces as they came, each to READY, DIRTY or SCRAP */
  receiveMarketReturn(i: { id: string; pieces: (import('@/femini/domain/market').PieceQty & { to: string })[]; note: string }): Promise<{ doc: string; pieces: number }>;
  /** the warehouse counted a marketplace return that came back: it waits for someone who approves returns (no stock moves) */
  countMarketReturn(i: { id: string; pieces: (import('@/femini/domain/market').PieceQty & { to: string })[]; note: string }): Promise<{ pieces: number }>;
  /** the approver's answer on a counted marketplace return: approved, it moves the stock today; rejected, back with the reason */
  reviewMarketReturn(i: { id: string; ok: boolean; note?: string }): Promise<{ doc: string; pieces: number } | null>;
  /** a marketplace return that will not come (refund only, lost by the courier…): closed without stock moves */
  closeMarketReturn(i: { id: string; note: string }): Promise<void>;
  renameShipmentEmployee(doc: string, name: string): Promise<number>;
  exportBackup(): Promise<import('./backup').Backup>;
  restoreBackup(backup: import('./backup').Backup): Promise<void>;
  restoreArchive(kind: 'pickup' | 'draft', id: string): Promise<void>;
  closeDay(date: string, auto?: boolean): Promise<void>;
  reopenDay(date: string): Promise<void>;
  setAutoClose(on: boolean): Promise<void>;
  /** shortage planning: short below `cover` days of stock; make enough for `target` days (settings permission) */
  setPlan(cover: number, target: number): Promise<void>;
  /** production by stock levels: at `min` or under urgent, up to `max` made, brought up to `goal` (pieces) */
  setLevels(lv: import('@/femini/domain/mfg').Levels): Promise<void>;
  setModelCosts(model: string, cost: number, price: number): Promise<void>;
  resetDemo?(): Promise<void>;
}
/** name written as "who did it" when nobody is signed in */
export const DEFAULT_ACTOR = 'مصعب';
let signedIn: string | null = null;
/** set by the account module from the signed-in team account */
export const setActor = (name: string | null) => { signedIn = name?.trim() || null; };
/** who is doing the operation now: the signed-in account's name, or the default */
export const actor = (): string => signedIn ?? DEFAULT_ACTOR;
