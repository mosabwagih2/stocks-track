export const cn = (...a: (string | false | null | undefined)[]): string => a.filter(Boolean).join(' ');
const NUM = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
/** a whole number with thousands commas (one formatter for the whole app: making one per number is slow) */
export const fmt = (n: number): string => NUM.format(Math.round(n));
export const pct = (a: number, b: number): number => (b ? Math.round((a / b) * 100) : 0);
