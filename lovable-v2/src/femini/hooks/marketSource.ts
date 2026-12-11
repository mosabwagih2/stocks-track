import { serverEdition } from '@/femini/data';
import { parseMarket, parseRefund, type MarketSheets, type MkLine, type RefundRow } from '@/femini/domain/market';

/**
 * Where the Amazon / noon sales come from (kept apart from hooks/market so the app's shared data can read them too).
 * The server reads the sales sheet every 10 minutes (cron); an open page asks for that copy every 10 minutes too.
 */
export const MARKET_KEY = ['market'] as const;
export interface MarketData { at: string; lines: MkLine[]; refunds: RefundRow[] }
export class MarketNotSet extends Error {}

export async function loadMarket(fresh: boolean): Promise<MarketData> {
  let r = await fetch(`/api/market/sheets${fresh ? '?fresh=1' : ''}`, { credentials: 'same-origin' }).catch(() => null);
  // local test server only: a copy of the sheet put in public/ for the session (never committed)
  if ((!r || !r.ok) && import.meta.env.DEV) r = await fetch('/market-dev.json').catch(() => null);
  const body = (await r?.json().catch(() => null)) as (MarketSheets & { at?: string; error?: string; message?: string }) | null;
  if (!r || !r.ok || !body) {
    if (body?.error === 'market_not_configured' || !serverEdition) throw new MarketNotSet(body?.message ?? 'ربط شيت المبيعات لسه ما اتعملش.');
    throw new Error(body?.message ?? 'مقدرتش أجيب شيت المبيعات.');
  }
  return { at: body.at ?? new Date().toISOString(), lines: parseMarket(body), refunds: body.refund ? parseRefund(body.refund) : [] };
}

/** the one query everybody shares (same key, same timing) */
export const marketQuery = { queryKey: MARKET_KEY, queryFn: () => loadMarket(false), staleTime: 10 * 60_000, refetchInterval: 10 * 60_000, retry: (n: number, e: Error) => !(e instanceof MarketNotSet) && n < 1, refetchOnWindowFocus: false } as const;
