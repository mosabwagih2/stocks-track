// Reads every Arabic text the app can show, straight from the source (and the server's messages from the PHP files), and
// turns it into the keys of src/femini/i18n/en.json. A text with values in it becomes a pattern: `بعت ${n} قطعة` and
// <p>بعت <b>{n}</b> قطعة</p> are both «بعت {0} قطعة». Used by src/femini/i18n/coverage.test.ts and by hand:
//   node tools/i18n-extract.mjs            the keys with no English yet
//   node tools/i18n-extract.mjs --unused   the entries no source text needs any more
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AR = /[\u0621-\u064a]/;

/** Files whose Arabic is never shown: spellings the sheets are read by, and the in-memory test server. */
const SKIP = [/\.test\.tsx?$/, /\/test(-data|-utils)?\//, /routeTree\.gen/, /\/i18n\//, /domain\/colors\.ts$/, /cpanel\/fake-/, /^src\/routes\//, /^src\/integrations\//];
/** Server files whose text never reaches a page (the AI's instructions and tools, Telegram, the installer). */
const PHP_DIRS = ['Auth', 'Controllers', 'Files', 'Market', 'Ops', 'Sync'];
const PHP_SKIP = /(Ai|AiPages|Telegram|Snapshot)\.php$/;

const walk = (dir, ok, out = []) => {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) { const p = `${dir}/${f.name}`; if (f.isDirectory()) walk(p, ok, out); else if (ok(p)) out.push(p); }
  return out;
};
const tidy = (s) => s.replace(/\s+/g, ' ').trim();
/** «{0} نص {1}» → placeholders numbered in reading order; ones with no text around them are not a sentence */
const number = (parts) => {
  const whole = parts.map((p) => (typeof p === 'string' ? p.replace(/[{}]/g, '') : '\u0000')).join('');
  return (/<\/?[a-z]/.test(whole) ? whole.split(/<[^>]*>/) : [whole]).flatMap((x) => x.split('\n'))   // a print page is translated tag by tag, a long message line by line
    .map((x) => { let n = 0; return tidy(x.replace(/\u0000/g, () => `{${n++}}`)); });
};
/** JSX text the way the compiler keeps it: lines trimmed, line breaks turned into one space */
const jsxText = (raw) => {
  const lines = raw.split(/\r\n|\n|\r/); let out = '';
  lines.forEach((l, i) => { let t = l.replace(/\t/g, ' '); if (i) t = t.replace(/^ +/, ''); if (i < lines.length - 1) t = t.replace(/ +$/, ''); if (t) out += (out && i ? ' ' : '') + t; });
  return out;
};
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&nbsp;/g, '\u00a0').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&laquo;/g, '«').replace(/&raquo;/g, '»');

export function keysOfTs(file, code) {
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = []; const add = (ks, n) => { for (const k of [ks].flat()) if (AR.test(k)) found.push({ key: k, line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1 }); };
  const isStr = (n) => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n);
  const strip = (n) => { while (ts.isParenthesizedExpression(n)) n = n.expression; return n; };
  const plus = (n) => ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken;
  const hasStr = (n) => { n = strip(n); return isStr(n) || ts.isTemplateExpression(n) || (plus(n) && (hasStr(n.left) || hasStr(n.right))); };
  // a text and its values: strings as they are, everything else a hole (visited on its own afterwards)
  const parts = (n, holes) => {
    n = strip(n);
    if (isStr(n)) return [n.text];
    if (ts.isTemplateExpression(n)) return [n.head.text, ...n.templateSpans.flatMap((s) => [...(isStr(strip(s.expression)) ? [strip(s.expression).text] : (holes.push(s.expression), [0])), s.literal.text])];
    if (plus(n) && hasStr(n)) return [...parts(n.left, holes), ...parts(n.right, holes)];
    holes.push(n); return [0];
  };
  const children = (node, holes) => {
    const out = [];
    for (const c of node.children) {
      if (ts.isJsxText(c)) { const t = decode(jsxText(c.text)); if (t) out.push(t); }
      else if (ts.isJsxExpression(c)) { if (!c.expression) continue; const e = strip(c.expression); if (isStr(e)) out.push(e.text); else { holes.push(e); out.push(0); } }
      else { holes.push(c); out.push(1); }   // an element
    }
    return out;
  };
  const visit = (n) => {
    if (ts.isImportDeclaration(n) || ts.isRegularExpressionLiteral(n) || ts.isTypeNode(n)) return;
    if (ts.isJsxElement(n) || ts.isJsxFragment(n)) {
      const holes = []; let p = children(n, holes);
      while (p[0] === 1) p = p.slice(1); while (p.at(-1) === 1) p = p.slice(0, -1);   // icons before / after the text
      add(number(p.map((x) => (typeof x === 'string' ? x : 0))), n);
      if (ts.isJsxElement(n)) visit(n.openingElement.attributes); holes.forEach(visit); return;
    }
    if (isStr(n)) { if (ts.isPropertyAssignment(n.parent) && n.parent.name === n) return; add(number([n.text]), n); return; }
    if (ts.isTemplateExpression(n) || (plus(n) && hasStr(n))) { const holes = []; add(number(parts(n, holes)), n); holes.forEach(visit); return; }
    ts.forEachChild(n, visit);
  };
  visit(sf); return found;
}

/** The server's messages: 'نص', "نص {$x}" and 'نص ' . $x . ' نص' */
export function keysOfPhp(code) {
  const src = code.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[\s;{}(),])(\/\/|#(?!\[)).*$/gm, '$1');
  const found = []; const re = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g; let m; const toks = [];
  while ((m = re.exec(src))) toks.push({ a: m.index, b: re.lastIndex, t: m[0] });
  const inner = (t) => (t[0] === "'" ? [t.slice(1, -1).replace(/\\(['\\])/g, '$1')] : t.slice(1, -1).replace(/\\n/g, '\n').replace(/\\"/g, '"').split(/(\{\$[^}]*\}|\$\w+(?:\[\w+\]|->\w+)?)/).map((x, i) => (i % 2 ? 0 : x)));
  for (let i = 0; i < toks.length; i++) {
    const p = inner(toks[i].t); const start = toks[i].a;
    for (;;) {   // glued with «.» to the next text of the same expression, one value (or none) between them
      const nx = toks[i + 1]; if (!nx) break; const gap = src.slice(toks[i].b, nx.a);
      if (/^\s*\.\s*$/.test(gap)) p.push(...inner(nx.t)); else if (/^\s*\.[^;?:,=[\]{}]*\.\s*$/.test(gap) && balanced(gap)) p.push(0, ...inner(nx.t)); else break; i++;
    }
    const after = /^\s*\.\s*[$(\w]/.test(src.slice(toks[i].b, toks[i].b + 12)); const before = /[\w)\]]\s*\.\s*$/.test(src.slice(Math.max(0, start - 12), start));
    for (const key of number([...(before ? [0] : []), ...p, ...(after ? [0] : [])])) if (AR.test(key)) found.push({ key, line: src.slice(0, start).split('\n').length });
  }
  return found;
}
const balanced = (s) => { let d = 0; for (const c of s) { if (c === '(') d++; if (c === ')' && --d < 0) return false; } return d === 0; };

export function extract() {
  const out = new Map(); const put = (f, list) => list.forEach(({ key, line }) => { if (!out.has(key)) out.set(key, `${f}:${line}`); });
  process.chdir(ROOT);
  for (const f of walk('src', (p) => /\.tsx?$/.test(p) && !SKIP.some((r) => r.test(p))).sort()) put(f, keysOfTs(f, fs.readFileSync(f, 'utf8')));
  for (const d of PHP_DIRS) for (const f of walk(`../php-app/app/src/${d}`, (p) => p.endsWith('.php') && !PHP_SKIP.test(p)).sort()) put(f, keysOfPhp(fs.readFileSync(f, 'utf8')));
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const keys = extract(); const f = `${ROOT}/src/femini/i18n/en.json`; const en = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
  if (process.argv.includes('--unused')) for (const k of Object.keys(en)) { if (!keys.has(k)) console.log(k); }
  else {
    const never = new Set(JSON.parse(fs.readFileSync(`${ROOT}/src/femini/i18n/never-shown.json`, 'utf8')));
    for (const [k, at] of keys) if (!(k in en) && !never.has(k)) console.log(`${at}\t${k}`);
  }
}
