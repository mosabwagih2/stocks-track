import { colorRank } from './constants';

/** The rows of a count: a model's colour with all its sizes, then the next colour (the shown order of colours; sizes as in the catalog). */
export function countOrder<T extends { model: string; color: string; size: string }>(skus: T[], models: string[], sizes: string[]): T[] {
  const at = (list: string[], x: string) => { const i = list.indexOf(x); return i < 0 ? list.length : i; };
  const seen = [...new Set(skus.map((s) => s.color))];   // colours with no place of their own keep the order they came in, never mixed
  return [...skus].sort((a, b) => at(models, a.model) - at(models, b.model) || a.model.localeCompare(b.model) || colorRank(a.color) - colorRank(b.color) || seen.indexOf(a.color) - seen.indexOf(b.color)
    || at(sizes, a.size) - at(sizes, b.size) || a.size.localeCompare(b.size, 'en', { numeric: true }));
}
