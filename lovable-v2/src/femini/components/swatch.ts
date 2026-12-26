import { colorsOf, dotBackground, UNKNOWN_DOT } from '@/femini/domain/colors';

/**
 * The dot next to a colour. In this order: the one a person picked (kept with the catalog, so everyone sees it), what the name
 * says (domain/colors.ts), then a pick this browser kept from before picks were shared.
 */
const KEY = 'femini-swatches'; const OLD_DEFAULT = '#7c5cff';   // the picker's old starting colour: kept by mistake, never a choice
const HEX = /^#[0-9a-f]{6}$/i;
let shared: Record<string, string> = {};
/** the catalog's picks, handed over with every new snapshot (hooks/data.tsx) */
export const shareSwatches = (hex: Record<string, string> | undefined) => { shared = hex ?? {}; };

function local(name: string): string | undefined {
  try { const h = (JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string> | null)?.[name]; return typeof h === 'string' && HEX.test(h) && h.toLowerCase() !== OLD_DEFAULT ? h : undefined; } catch { return undefined; }
}
export const swatchOf = (name: string): string => {
  if (Object.hasOwn(shared, name) && HEX.test(shared[name])) return shared[name];
  const said = colorsOf(name); return said.length ? dotBackground(said) : local(name) ?? UNKNOWN_DOT;
};
