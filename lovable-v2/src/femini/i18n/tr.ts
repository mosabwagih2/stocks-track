/**
 * The English version. The app is written, stored and calculated in Arabic; English is only how it is SHOWN: `tr` turns a
 * text into English at the moment it reaches the screen (jsx-runtime.ts), a print page, an Excel file or a browser dialog.
 * Nothing translated ever goes back into the data, a comparison or a request, so both languages do exactly the same work.
 *
 * The dictionary (en.json) is keyed by the Arabic text itself. A text with values in it is a pattern: «بعت {0} قطعة».
 * In the English, {0} is the value and {0#piece|pieces} is the word that goes with it (one / any other number).
 * {0:n} takes a number only («من 5» is «of 5», «من 5 نوفمبر» is «from 5 November»): words.ts.
 * coverage.test.ts fails when a text in the source has no English.
 */
export type Lang = 'ar' | 'en';
export const LANG_KEY = 'femini-lang';

const AR = /[\u0600-\u06ff]/;            // letters and Arabic punctuation
const LETTER = /[\u0621-\u064a]/;
const BIDI = /[\u200e\u200f\u061c\u2066-\u2069]/g;
/** one character stands for a piece of the page (an element) inside a sentence: see jsx-runtime.ts */
export const HOLE = 0xe000; const HOLES = /[\ue000-\ue7ff]/g; const isHole = (c: string) => c >= '\ue000' && c <= '\ue7ff';

/** an item's code is an identifier: «X1-ساده-L» stays as it is */
const CODE = /^[A-Za-z0-9_.]+-\S+$/;

interface Pattern { re: RegExp; lit: string; en: string; score: number; size: number }
let words: Map<string, string> | null = null; let patterns: Pattern[] = [];
let phrase: (s: string) => string = (s) => s;
const cache = new Map<string, Hit>(); const missed = new Set<string>();
interface Hit { text: string; score: number }   // score: letters matched by the dictionary (0 = not known as a whole)

export const english = () => words !== null;
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** «{0} قطعة من {1}» → a regular expression. A value may be missing, and then so is the space beside it. */
function compile(key: string, en: string): Pattern {
  // «{0}د» (minutes), «أوردر{0}»: whole words, never a piece of a longer one («محمود», «أوردرات»). «بال{0}» does take a word.
  const p = key.split(/\{\d+(?::n)?\}/); const digits = /\{0:n\}/.test(key); let re = '^'; const edge = (w?: string) => w !== undefined && LETTER.test(w) && !/^(ال|بال|لل|و)$/.test(w);
  p.forEach((lit, i) => {
    const pre = i > 0, post = i < p.length - 1; let t = lit;
    if (pre) {
      const before = p[i - 1]; const a = before.trim() !== '' && before.endsWith(' '), b = t.trim() !== '' && t.startsWith(' ');
      if (t === ' ') { re += `${a ? ' ?' : ''}(.*?) ?`; t = ''; }   // two values side by side
      else if (a && b) { re += '(?: (.+?))? '; t = t.slice(1); }
      else if (b && i === 1 && !before) { re += '(?:(.+?) )?'; t = t.slice(1); }
      else if (a && !t && !post) re += '(?: (.+?))?';
      else re += (a ? ' ?' : '') + (edge(/[\u0621-\u064a]*$/.exec(before)![0]) ? '(?![\\u0621-\\u064a])' : '') + '(.*?)' + (edge(/^[\u0621-\u064a]*/.exec(t)![0]) ? '(?<![\\u0621-\\u064a])' : '');
    }
    if (post && t.endsWith(' ')) t = t.slice(0, -1);
    re += esc(t);
  });
  if (digits) re = re.replace('(.+?)', '([\\d.,\\u2066-\\u2069\\ue000-\\ue7ff]+)');
  const lits = p.map((x) => x.trim()); const lit = lits.reduce((a, b) => (b.length > a.length ? b : a), '');
  return { re: new RegExp(re + '$', 's'), lit, en, size: p.join('').length, score: (key.match(/[\u0621-\u064a]/g) ?? []).length + (digits ? 0.5 : 0) };
}

/** Turns English on. `known` translates a colour or a date left inside a text the dictionary does not have. */
export function installEnglish(dict: Record<string, string>, known?: (s: string) => string) {
  words = new Map(); patterns = []; cache.clear(); missed.clear(); if (known) phrase = known;
  for (const [k, v] of Object.entries(dict)) if (/\{\d+(:n)?\}/.test(k)) patterns.push(compile(k, v)); else words.set(k, v);
  patterns.sort((a, b) => b.score - a.score || b.size - a.size);
}
export function uninstallEnglish() { words = null; patterns = []; cache.clear(); }

type NumOf = (hole: string) => string;
const noNum: NumOf = () => '';
/** the number beside the word is one: «1», «· 1», «+1», not «21» or «0.1» */
const one = (v: string) => /(?:^|[^\d.,])1$/.test(v.replace(BIDI, '').trim());
function fill(en: string, args: string[], raw: string[], numOf: NumOf): string {
  const out = en.replace(/\{(\d+)(?:#([^|}]*)\|([^}]*))?\}/g, (_, i: string, a?: string, b?: string) => {
    if (a === undefined) return args[+i] ?? '';
    const r = (raw[+i] ?? '').trim(); return one(r.length === 1 && isHole(r) ? numOf(r) : r) ? a : b!;
  });
  return tidy(out).replace(/ ([,.;:!?)])(?=\s|$)/g, '$1').replace(/\( /g, '(');
}

function look(s: string, numOf: NumOf): Hit | null {
  const w = words!.get(s); if (w !== undefined) return { text: w, score: s.length };
  let best: { p: Pattern; args: string[]; raw: string[]; empty: number } | null = null;
  const list = s.split(' · ');   // labels side by side, each known by itself
  if (list.length > 1 && list.every((x) => !AR.test(x) || words!.has(x))) return { text: list.map((x) => words!.get(x) ?? x).join(' · '), score: s.length };
  for (const p of patterns) {
    if (best && p.score < best.p.score) break;   // sorted: the sentence with the most words of its own wins, then the one with no value missing
    if (p.lit && !s.includes(p.lit)) continue;
    const m = p.re.exec(s); if (!m) continue;
    const raw = m.slice(1).map((x) => x ?? ''); const args = raw.map((x) => (AR.test(x) ? core(x, numOf).text : x));
    if (p.score < 2 && raw.some((x) => !/^[\d.,+\-−~≈\s\u2066-\u2069\ue000-\ue7ff]*$/.test(x))) continue;   // «{0} م», «{0} ج»: a number and its unit
    if (p.score < 8 && raw.some((x, i) => (i < raw.length - 1 ? /[.؟!](\s|$)/ : /[.؟!]\s/).test(x))) continue;   // «{0} من {1}» does not reach over the end of a sentence
    // a few common words around a long Arabic text are a note somebody wrote, not one of the app's sentences
    if (p.score < 8 && args.some((x) => (x.match(/[\u0621-\u064a]+/g) ?? []).length > 3)) continue;
    const empty = raw.filter((x) => !x.trim()).length; if (!best || empty < best.empty) best = { p, args, raw, empty };
    if (!empty) break;
  }
  return best && { text: fill(best.p.en, best.args, best.raw, numOf), score: best.p.score };
}

/** Arabic punctuation left between English words */
const marks = (s: string) => s.replace(/\s*،\s*/g, ', ').replace(/؛/g, ';').replace(/؟/g, '?').replace(/٪/g, '%').replace(/«/g, '“').replace(/»/g, '”').replace(/←/g, '→');

function core(input: string, numOf: NumOf): Hit {
  const lead = /^\s*/.exec(input)![0], trail = input.length > lead.length ? /\s*$/.exec(input)![0] : ''; const s = tidy(input);
  if (!s || !AR.test(s) || CODE.test(s)) return { text: input, score: 0 };
  const hit = look(s, numOf); if (hit) return { text: lead + hit.text + trail, score: hit.score };
  // several sentences one after the other: the longest known ones first
  const line = s.split(/(?<=[.؟!:])\s+/);
  if (line.length > 1) {
    const out: string[] = []; let known = 0;
    for (let i = 0; i < line.length;) {
      let n = line.length - i - (i ? 0 : 1); let h: Hit | null = null;
      for (; n > 1 && !(h = AR.test(line.slice(i, i + n).join(' ')) ? look(line.slice(i, i + n).join(' '), numOf) : null); n--);
      n = Math.max(1, n); if (h) known += h.score; out.push(h ? h.text : core(line[i], numOf).text); i += n;
    }
    return { text: lead + out.join(' ') + trail, score: known };
  }
  // a sentence with an addition the app writes with its own mark («، منهم 5», «· متأخر», «(من شيت)»): the last one first
  for (let i = s.length - 1; i > 0; i--) {
    if (!'·،(.'.includes(s[i])) continue;
    const end = look(s.slice(i), numOf); if (!end || !end.score) continue;
    const head = core(s.slice(0, i), numOf); return { text: lead + head.text.trimEnd() + (/^[,.;:]/.test(end.text) ? '' : ' ') + end.text + trail, score: 0 };
  }
  // not one sentence: its parts («جاهز · 5 قطع», «من X، لـ Y», «العنوان: …»)
  for (const sep of [/(\s*[·•|\n]\s*|\s+[–—]\s+)/, /(\s*،\s+)/, /(؛\s*)/, /(\s*[()«»"]\s*)/]) {
    const parts = s.split(sep); if (parts.length < 2) continue;
    const text = parts.map((x, i) => (i % 2 ? x : core(x, numOf).text)).join('');
    if (parts.some((x, i) => i % 2 === 0 && LETTER.test(x))) return { text: lead + marks(text) + trail, score: 0 };
  }
  const known = phrase(s); if (LETTER.test(known) && missed.size < 5000) missed.add(s);
  return { text: lead + (LETTER.test(known) ? known : marks(known)) + trail, score: 0 };
}

export function trHit(s: string, numOf: NumOf = noNum): Hit {
  if (!words || !AR.test(s)) return { text: s, score: 0 };
  const key = s.replace(HOLES, (h) => `${h}${one(numOf(h)) ? '\u0001' : ''}`);
  const old = cache.get(key); if (old) return old;
  // «\u206745 د\u2069»: a piece kept right to left inside the Arabic line is kept left to right in the English one
  s = s.replace(/\u2067([^\u2069]*)\u2069/g, (_, x: string) => `\u2066${core(x, numOf).text}\u2069`);
  const hit = s.includes('\n') ? { text: s.split('\n').map((l) => core(l, numOf).text).join('\n'), score: 0 } : core(s, numOf);
  if (cache.size > 20_000) cache.clear(); cache.set(key, hit); return hit;
}
/** A text as it is shown: itself in Arabic, its English in the English version. For showing only, never for saving. */
export const tr = (s: string): string => trHit(s).text;
/** A word whose English depends on where it stands («برا» is a bra, and a hold that is out): the English given here. */
export const say = (ar: string, en: string): string => (words ? en : ar);
/** the same, for the titles of a table's columns */
const HEADS: Record<string, string> = { اليوم: 'Day', أيام: 'Days', يوم: 'Days', مرتجع: 'Returned' };
export const trHead = (s: string): string => (words && HEADS[s.trim()]) || tr(s);
/** What a search box looks in: the text and, in the English version, its English too. */
export const searchable = (s: string): string => { if (!words) return s; const t = tr(s); return t === s ? s : `${s} ${t}`; };
/** the Arabic texts shown so far that have no English (tests and the page crawl read it) */
export const missedTexts = (): string[] => [...missed];
