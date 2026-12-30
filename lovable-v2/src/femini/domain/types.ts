export type Loc = 'READY' | 'DIRTY' | 'FACTORY' | 'SCRAP' | 'LOST';
export type ExtLoc = 'EXT_OPEN' | 'EXT_FACTORY' | 'EXT_CH' | 'EXT_SHOP' | 'EXT_ADJ' | 'EXT_OFF' | 'EXT_HOLD' | 'EXT_COMP';
export type AnyLoc = Loc | ExtLoc;

export interface Model { code: string; name: string; /** data URL (demo) or storage path (Supabase) of the square product photo */ image?: string | null }
/** `was`: the model's first code, when it was renamed. The item's own code (`id`) keeps it for good: moves and orders are written by it.
 * `vc`: what Vendoor calls this colour of this model, when it is another name («اخضر» for our «مينت جرين»). */
export interface Sku { id: string; model: string; color: string; size: string; minAlert: number; was?: string; vc?: string[] }

export interface Move {
  id: number; ts: string; date: string; sku: string; qty: number;
  from: AnyLoc; to: AnyLoc; type: string; doc: string; by: string; note: string;
}

export type OrderStatus = 'open' | 'shipped' | 'cancelled';
export interface CancelInfo {
  at: string; by: string; reason: string; was: 'open' | 'shipped'; returned: boolean; doc?: string | null; attachment?: string;
}
export interface Order {
  ref: string; waybill: string; type: 'new' | 'exchange'; gov: string; total: number;
  /** one SKU id per piece */
  lines: string[];
  /** lines that could not be mapped to the catalog while importing */
  unmapped: unknown[];
  pickupId: string; status: OrderStatus;
  shippedBy?: string | null; shippedAt?: string | null; shipDoc?: string | null;
  cancel?: CancelInfo | null;
  /** set when a return (RTN) was confirmed for this order */
  returned?: { doc: string; at: string } | null;
}
export interface Pickup { id: string; label: string; date: string; channel: string; source: string }
export interface OriginalFile { id: string; owner: string; kind: string; name: string; mime: string; size: number; at: string; path: string }
export interface DayClose { /** server row id (server edition) */ id?: string; date: string; at: string; by: string; auto: boolean; status: 'closed' | 'reopened'; /** when it was reopened: the day stays open for the rest of that Cairo day */ reopenedAt?: string; summary: Record<string, number>; report?: { requestedOrders: number; open: number; blocked: number; team: [string, number][] } }

export type SupplyRule =
  | { kind: 'none' }
  | { kind: 'order'; qty: number }
  | { kind: 'pieces'; qty: number; model?: string }
  | { kind: 'range'; qty: number; from: number; to: number };
export interface Supply {
  id: string; name: string; unit: string; pack: number; packName: string; minAlert: number; note: string; archived: boolean; archivedBy?: string; rule: SupplyRule;
}
export type SupplyKind = 'open' | 'rcv' | 'issue' | 'count' | 'auto' | 'rev';
export interface SupplyEntry {
  id: number; date: string; item: string; qty: number; kind: SupplyKind; why: string; doc: string | null; by: string; reversed: boolean;
}

export interface Doc {
  no: string; type: string; date: string; by: string; status: 'done' | 'reversed';
  hdr: Record<string, unknown>; lines: { sku: string; qty: number }[]; attachment?: string | null;
}

export type Balances = Record<string, Partial<Record<Loc, number>>>;

export interface Snapshot {
  today: string;
  models: Model[];
  /** colour name -> the dot a person picked for it (everyone sees it); any other colour's dot comes from its name (domain/colors.ts) */
  hex?: Record<string, string>;
  skus: Sku[];
  /** removed (archived) variants, kept for the history and for restoring */
  archivedSkus: Sku[];
  /** models removed whole: their name and photo, for the archive list */
  archivedModels?: Model[];
  balances: Balances;
  pickups: Pickup[];
  orders: Order[];
  supplies: Supply[];
  supplyLog: SupplyEntry[];
  docs: Doc[];
  /** unfinished operations saved to finish later */
  drafts: OpDraft[];
  /** shop names used before */
  shops: string[];
  /** most recent ledger rows (newest first) */
  moves: Move[];
  colors: { code: string; ar: string }[];
  sizes: string[];
  files: OriginalFile[];
  /** `fresh`: archived by «بداية جديدة» — a reference for customer returns only, never listed or restored */
  archivedPickups: { pickup: Pickup; orders: Order[]; by?: string; at?: string; fresh?: string }[];
  /** who archived each catalog variant ('' for older ones) */
  archivedSkuBy: Record<string, string>;
  archivedDrafts: OpDraft[];
  holds: import('./holds').Hold[];
  settles: import('./settle').Settlement[];
  /** what each Amazon / noon code is made of */
  recipes: import('./market').Recipe[];
  /** Amazon / noon sheet lines and what the stock did with them */
  mkposts: import('./market').MkPost[];
  /** production orders (أوردرات التصنيع), one a day */
  mfg: import('./mfg').MfgOrder[];
  /** factory deliveries (توريدات المصنع): domain/delivery.ts */
  deliveries: import('./delivery').FactoryDelivery[];
  /** deliveries the factory started and saved without sending (status «draft»), shared with everyone, newest first */
  deliveryDrafts: import('./delivery').FactoryDelivery[];
  closes: DayClose[];
  autoClose: boolean;
  /** shortage planning (Settings): a piece is short when it lasts fewer than `cover` days; make enough for `target` days */
  plan: { cover: number; target: number; /** production by stock levels (pieces) */ lv: import('./mfg').Levels };
  lastBackup: string | null;
  costs: Record<string, { cost: number; price: number }>;
  /** server edition: every day up to this date is closed */
  lock?: string | null;
  /** the factory (المصنع / MRP): clients, models, materials, work orders, payments: domain/factory.ts */
  fac: import('./factory').FacState;
}

/** A customer return waiting for approval (in its draft's hdr.review): who sent it, and the notes both ways. */
export interface ReturnReview { state: 'pending' | 'rejected'; by: string; at: string; /** a size-swap request: the side that sent it (the other side approves it) */ side?: 'mgr' | 'wh'; notes: { at: string; by: string; kind: 'send' | 'ok' | 'reject' | 'note'; text: string }[] }
export interface OpDraft { id: string; type: string; date: string; hdr: Record<string, unknown>; lines: Record<string, unknown>[]; updatedAt: string; archivedBy?: string; archivedAt?: string }
