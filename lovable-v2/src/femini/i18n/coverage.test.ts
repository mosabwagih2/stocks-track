import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error a plain script, shared with the command line
import { extract } from '../../../tools/i18n-extract.mjs';
import en from './en.json';
import never from './never-shown.json';
import { installEnglish, tr, uninstallEnglish } from './tr';
import { DATA_EN, knownWords } from './words';

const dict = en as Record<string, string>; const AR = /[\u0621-\u064a]/;
const holes = (s: string) => [...new Set([...s.matchAll(/\{(\d+)(?:#[^}]*)?\}/g)].map((m) => m[1]))].sort().join();
/** the only English texts that quote Arabic on purpose: the name of a sheet that is always written in Arabic */
const QUOTES = /تسوية Femini-G-/;

/**
 * Every text the app or the server can show has its English. A new Arabic text fails here with its place: add it to en.json
 * (`node tools/i18n-extract.mjs` lists what is missing), or to never-shown.json when it is never on a screen (a sheet's column).
 */
describe('the English version covers every text', () => {
  const keys = extract() as Map<string, string>;
  // strict on a developer's machine; on GitHub it is a warning (check-and-deploy.yml): a missing English shows in Arabic and never holds a fix back
  it.skipIf(!!process.env.CI)('has an English for every Arabic text in the source', () => {
    const skip = new Set(never as string[]);
    expect([...keys].filter(([k]) => !(k in dict) && !skip.has(k)).map(([k, at]) => `${at}  ${k}`)).toEqual([]);
    expect(keys.size).toBeGreaterThan(4000);   // the reader itself still works
  });
  it('is English, with the same values as the Arabic', () => {
    expect(Object.entries(dict).filter(([, v]) => !v.trim() || (AR.test(v) && !QUOTES.test(v)))).toEqual([]);
    expect(Object.entries(dict).filter(([k, v]) => holes(k) !== holes(v))).toEqual([]);
  });
});

describe('every sentence with values finds its own English', () => {
  beforeAll(() => installEnglish({ ...DATA_EN, ...dict }, knownWords(dict))); afterAll(uninstallEnglish);
  it('fills the values in the right places', () => {
    const fill = (s: string, v: (i: number) => string) => s.replace(/\{(\d+)#([^|}]*)\|([^}]*)\}/g, (_, _i, _a, b: string) => b).replace(/\{(\d+)\}/g, (_, i: string) => v(+i));
    const val = (i: number) => String(700 + i * 11);
    const wrong = Object.entries(dict).filter(([k]) => /\{\d/.test(k) && !/\{\d+\}\s*\{\d+\}/.test(k) && !(k.replace('{0}', '{0:n}') in DATA_EN) /* another English beside a number: words.ts */).filter(([k, v]) => tr(fill(k, val)).replace(/\s+/g, ' ') !== fill(v, val).replace(/\s+/g, ' ').trim());
    expect(wrong.map(([k]) => `${k} → ${tr(fill(k, val))}`)).toEqual([]);
  });
  it('leaves no Arabic when values side by side are filled, or one of them is empty', () => {
    const keys = Object.keys(dict).filter((k) => /\{\d/.test(k) && !QUOTES.test(dict[k]));
    const out = keys.flatMap((k) => [-1, ...holes(k).split(',').map(Number)].map((off) => k.replace(/\{(\d+)\}/g, (_, i: string, at: number) => (+i !== off ? '5' : /[\u0621-\u064a]/.test(k[at - 1] ?? '') && /[\u0621-\u064a]/.test(k[at + 3] ?? '') ? ' ' : '')))).map((x) => [x, tr(x)]).filter(([, t]) => AR.test(t));
    expect(out.map(([x, t]) => `${x} → ${t}`)).toEqual([]);
  });
});
