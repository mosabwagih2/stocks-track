/**
 * A ticket opened by the system (a return's problems: domain/returnTicket.ts; a delivery that arrived different:
 * SyncService::deliveryDiffText) keeps one Arabic text. This reads it back into what it says, so it is shown as a page and not as
 * a block of lines, the tickets opened before included. A text somebody wrote by hand is not one of these: null.
 */
export type ProblemKind = 'lost' | 'extra' | 'swap' | 'scrap' | 'dirty' | 'short' | 'more' | 'kept';
export const PROBLEM_AR: Record<ProblemKind, string> = { lost: 'مفقود', extra: 'قطع زيادة', swap: 'رجع مختلف', scrap: 'هالك', dirty: 'محتاج نضافة', short: 'ناقص', more: 'زيادة', kept: 'تسليم جزئي' };
/** in this order everywhere: what is not there first, what needs nothing last */
export const PROBLEMS: ProblemKind[] = ['lost', 'short', 'swap', 'extra', 'more', 'scrap', 'dirty', 'kept'];
export interface Problem { kind: ProblemKind; n: number; /** «BR1 · اسود · XL», or an item code */ item: string; /** what came instead */ to?: string; /** «منها 1 نضافة», «بعت 4، جه 3» */ more?: string }
export interface TicketFacts { problems: Problem[]; order?: { code: string; waybill: string; gov: string; pieces: number; shipped: string; by: string }; counted?: { by: string; at: string }; note: string; link: string }

const BULLET: [RegExp, (m: RegExpExecArray) => Problem][] = [
  [/^• رجع مختلف \((\d+)\): (.+?) ← رجع (.+)$/, (m) => ({ kind: 'swap', n: +m[1], item: m[2], to: m[3] })],
  [/^• مفقود (\d+): (.+)$/, (m) => ({ kind: 'lost', n: +m[1], item: m[2] })],
  [/^• نضافة (\d+): (.+)$/, (m) => ({ kind: 'dirty', n: +m[1], item: m[2] })],
  [/^• هالك (\d+): (.+)$/, (m) => ({ kind: 'scrap', n: +m[1], item: m[2] })],
  [/^• تسليم جزئي (\d+)[^:]*: (.+)$/, (m) => ({ kind: 'kept', n: +m[1], item: m[2] })],
  [/^• قطعة زيادة (\d+)[^:]*: (.+?)(?: \((منها [^)]+)\))?$/, (m) => ({ kind: 'extra', n: +m[1], item: m[2], ...(m[3] ? { more: m[3] } : {}) })],
  [/^(\S+): (بعت (\d+)، (?:جه|وصل) (\d+))(?: \([^)]*\))?$/, (m) => ({ kind: +m[4] < +m[3] ? 'short' : 'more', n: Math.abs(+m[4] - +m[3]), item: m[1], more: m[2] })],
  [/^(\S+): ما اتبعتش، جه (\d+)(?: \([^)]*\))?$/, (m) => ({ kind: 'more', n: +m[2], item: m[1], more: 'ما اتبعتش' })],
];

export function ticketFacts(text: string): TicketFacts | null {
  const out: TicketFacts = { problems: [], note: '', link: '' }; const note: string[] = [];
  for (const raw of text.split('\n')) {
    const l = raw.trim(); if (!l || l === 'المشاكل:') continue;
    let m = /^أوردر (\S+) · (.+)$/.exec(l);
    if (m && !out.order) {
      const o = { code: m[1], waybill: '', gov: '', pieces: 0, shipped: '', by: '' };
      for (const x of m[2].split(' · ')) {
        const w = /^بوليصة (.+)$/.exec(x), n = /^(\d+) قطعة$/.exec(x), s = /^اتشحن (\S+)(?: مع (.+))?$/.exec(x);
        if (w) o.waybill = w[1]; else if (n) o.pieces = +n[1]; else if (s) { o.shipped = s[1]; o.by = s[2] ?? ''; } else o.gov = x;
      }
      out.order = o; continue;
    }
    m = /^جرد المرتجع: (.+?)(?: · (\d{4}-\d\d-\d\d \d\d:\d\d))?$/.exec(l); if (m && !out.counted) { out.counted = { by: m[1], at: m[2] ?? '' }; continue; }
    m = /^المرتجع: (https?:\S+)$/.exec(l); if (m) { out.link = m[1]; continue; }
    const hit = BULLET.map(([re, f]) => { const x = re.exec(l); return x && f(x); }).find(Boolean); if (hit) { out.problems.push(hit); continue; }
    note.push(l.replace(/^ملاحظة: /, ''));
  }
  out.note = note.join('\n');
  return out.problems.length ? out : null;
}

/** how many pieces of each problem, in the one order */
export const problemSums = (f: TicketFacts): { kind: ProblemKind; n: number }[] => PROBLEMS.map((kind) => ({ kind, n: f.problems.filter((p) => p.kind === kind).reduce((a, p) => a + p.n, 0) })).filter((x) => x.n > 0);

/** the number of the delivery a ticket is about, from the title the server gives it: «فرق في التوريد #012», «فرق في توريد المحل SHP-0090 (…)»; '' when it has none */
export const deliveryNo = (title: string): string => /^فرق في (?:التوريد (#\d+)|توريد المحل (SHP-\d+))/.exec(title)?.slice(1).find(Boolean) ?? '';
