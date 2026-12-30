// LOCAL TEST ONLY: runs the server edition in the browser against an in-memory copy of the PHP server's rules
// (src/femini/data/cpanel/fake-server.ts), started from a copy of the live data (.local/boot.json, never committed).
//   npx vite --config vite.cpanel-dev.config.ts
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import fs from 'node:fs';

const BOOT = process.env.FEMINI_LIVE_BOOT || path.resolve(__dirname, '.local/boot.json');

function fakeServer(): Plugin {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let srv: any = null;
  const answered = new Set<string>();
  const uploaded = new Map<number, { type: string; data: Buffer }>();
  const inboxState = new Map<number, { status: string; result: string }>();
  return {
    name: 'femini-fake-server',
    async configureServer(server) {
      const { createFakeServer } = await server.ssrLoadModule('/src/femini/data/cpanel/fake-server.ts');
      const boot = JSON.parse(fs.readFileSync(BOOT, 'utf8'));
      const u = boot.user ?? { id: 'u1', name: 'Mosab', role: 'admin', perms: [] };
      srv = createFakeServer(boot, { id: u.id, name: u.name, role: u.role, perms: u.perms ?? [] });
      const { createFakeOps } = await server.ssrLoadModule('/src/femini/data/cpanel/fake-ops.ts');
      const ops = createFakeOps({ id: u.id, name: u.name, role: u.role, perms: u.perms ?? [] },
        (boot.state.users ?? [{ id: u.id, name: u.name }]).map((x: { id: string; name: string }) => ({ id: x.id, name: x.name })), boot.tickets ?? []);
      const json = (res: import('node:http').ServerResponse, code: number, body: unknown) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); };
      const read = (req: import('node:http').IncomingMessage) => new Promise<string>((ok) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => ok(b)); });
      server.middlewares.use(async (req, res, next) => {
        const url = req.url ?? '/';
        if (url.startsWith('/api/sync/rev')) return json(res, 200, { ok: true, rev: srv.rev });
        if (url.startsWith('/api/sync/pull')) return json(res, 200, srv.pull(Number(new URL(url, 'http://x').searchParams.get('since') ?? 0)));
        if (url.startsWith('/api/sync/push')) {
          const body = JSON.parse(await read(req)); const r = srv.push(body);
          // SyncService::shopNotices: a shop supply that arrived with a difference opens a ticket
          if (r.ok) for (const x of body.coll?.docs?.up ?? []) if (x.type === 'SHP' && x.hdr?.recv?.kind === 'partial' && !answered.has(x.no)) {
            answered.add(x.no); const m = new Map<string, [number, number]>();
            for (const l of x.lines) m.set(l.sku, [(m.get(l.sku)?.[0] ?? 0) + l.q, 0]);
            for (const l of x.hdr.recv.lines) m.set(l.sku, [m.get(l.sku)?.[0] ?? 0, (m.get(l.sku)?.[1] ?? 0) + l.q]);
            const diff = [...m].filter(([, [s, g]]) => s !== g);
            ops('POST', '/api/tickets', { action: 'create', force: true, t: { type: diff.some(([, [s, g]]) => g > s) ? 'wrong' : 'lost', title: `فرق في توريد المحل ${x.no}`, refs: '', follow: 'shop', owner: (boot.state.users ?? []).find((p: { name: string }) => p.name === x.by)?.id ?? u.id,
              text: diff.map(([k, [s, g]]) => `${k}: بعت ${s}، وصل ${g}`).join('\n') + (x.hdr.recv.note ? `\n${x.hdr.recv.note}` : '') } });
          }
          return r.ok ? json(res, 200, { ok: true, rev: r.rev, prev: r.prev }) : json(res, r.status, { ok: false, error: r.error, message: r.message }); }
        // the WhatsApp inbox: every file in .local/inbox named "<slot>__<name>" (slot ops / returns / settle) is one item;
        // "cancel__<code> <message>.txt" is a cancel request without a photo, ".jpg" / ".png" one with the photo
        if (url.startsWith('/api/inbox') || /^\/api\/files\/9\d{5}\b/.test(url)) {
          const dir = path.join(path.dirname(BOOT), 'inbox');
          const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^(ops|returns|settle|cancel)__/.test(f)).sort() : [];
          const items = files.map((f, i) => { const [slot, name] = f.split('__'); const st = inboxState.get(i + 1) ?? { status: 'new', result: '' };
            return { id: i + 1, slot, status: st.status, group: slot === 'settle' ? 'حسابات Femini G' : slot === 'returns' ? 'مرتجعات Femini G' : 'Femini G - Vendoor - Operation', sender: 'تجربة', caption: '', sentAt: new Date(fs.statSync(path.join(dir, f)).mtimeMs).toISOString(), at: new Date().toISOString(), fileId: slot === 'cancel' && !/\.(jpe?g|png)$/i.test(name) ? 0 : 900001 + i, fileName: slot === 'cancel' ? '' : name, ...(slot === 'cancel' ? { ref: name.split(' ')[0], caption: name.replace(/\.\w+$/, '') } : {}), result: st.result, doneBy: null, doneByName: '', doneAt: null, _path: path.join(dir, f) }; });
          const fg = /^\/api\/files\/(9\d{5})/.exec(url);
          if (fg) { const it = items.find((x) => x.fileId === Number(fg[1])); if (!it) return json(res, 404, { ok: false }); res.setHeader('Content-Type', 'application/octet-stream'); return res.end(fs.readFileSync(it._path)); }
          const strip = ({ _path, ...x }: Record<string, unknown>) => (void _path, x);   // eslint-disable-line @typescript-eslint/no-unused-vars
          if (req.method === 'GET') return json(res, 200, { ok: true, list: items.map(strip).reverse() });
          const b = JSON.parse((await read(req)) || '{}'); const cur = inboxState.get(b.id) ?? { status: 'new', result: '' };
          if (b.action === 'claim') { const ok = cur.status === 'new'; if (ok) inboxState.set(b.id, { status: 'busy', result: '' }); const it = items.find((x) => x.id === b.id); return json(res, 200, { ok: true, item: { ...(it ? strip(it) : {}), status: ok ? 'busy' : cur.status, claimed: ok } }); }
          if (b.action === 'reopen') inboxState.set(b.id, { status: 'new', result: '' });
          else if (cur.status === 'new' || cur.status === 'busy') inboxState.set(b.id, { status: b.action === 'done' ? 'done' : 'dismissed', result: String(b.result ?? '') });
          const it = items.find((x) => x.id === b.id); return json(res, 200, { ok: true, item: { ...(it ? strip(it) : {}), ...inboxState.get(b.id) } });
        }
        if (url.startsWith('/api/files/pack')) {   // FilesController::pack, without making them small
          const pics: Record<string, string> = {};
          for (const id of (new URL(url, 'http://x').searchParams.get('ids') ?? '').split(',').filter((x) => /^\d+$/.test(x))) {
            const up = uploaded.get(Number(id)); const f = path.join(path.dirname(BOOT), 'files', id); const data = up?.data ?? (fs.existsSync(f) ? fs.readFileSync(f) : null);
            if (data) pics[id] = `data:image/jpeg;base64,${data.toString('base64')}`;
          }
          return json(res, 200, { ok: true, pics });
        }
        // files from the backup (tools/backup-to-boot.mjs wrote them to .local/files); thumbnails are the file itself
        const fileGet = /^\/api\/files\/(\d+)/.exec(url);
        if (fileGet && req.method === 'GET') {
          const up = uploaded.get(Number(fileGet[1])); if (up) { res.setHeader('Content-Type', up.type); return res.end(up.data); }
          const f = path.join(path.dirname(BOOT), 'files', fileGet[1]);
          if (!fs.existsSync(f)) return json(res, 404, { ok: false, message: 'not in the local test server' });
          const type = fs.existsSync(`${f}.type`) ? fs.readFileSync(`${f}.type`, 'utf8') : 'application/octet-stream';
          res.setHeader('Content-Type', type); return res.end(fs.readFileSync(f));
        }
        if (url.startsWith('/api/files') && req.method === 'POST') {   // kept in memory until a restart, so an uploaded photo shows
          const body = await new Promise<Buffer>((ok) => { const b: Buffer[] = []; req.on('data', (c) => b.push(c)); req.on('end', () => ok(Buffer.concat(b))); });
          const mark = `--${/boundary=(.+)$/.exec(String(req.headers['content-type']))?.[1] ?? ''}`; const text = body.toString('latin1'); const id = 800_000 + uploaded.size;
          const part = text.split(mark).find((x) => /name="file"/.test(x)) ?? ''; const at = part.indexOf('\r\n\r\n');
          const type = /content-type:\s*(\S+)/i.exec(part)?.[1] ?? 'image/jpeg'; const data = Buffer.from(part.slice(at + 4, -2), 'latin1'); uploaded.set(id, { type, data });
          return json(res, 201, { ok: true, file: { id, name: 'file', mime: type, size: data.length, hasThumb: false, uploadedAt: '2026-11-08 10:00:00' } });
        }
        // Amazon / noon orders with their history: samples next to the boot file (.local/trial/market-orders.json, never committed)
        if (url.startsWith('/api/market/')) {
          const f = path.join(path.dirname(BOOT), 'market-orders.json');
          const all = (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : []) as { ch: string; order: string; day: string; lines: Record<string, { sku: string; qty: number; status: string; raw: Record<string, string> }>; events: unknown[] }[];
          // the sales sheet the page reads, made of the same samples
          if (url.startsWith('/api/market/sheets')) {
            const rows = (ch: string) => all.filter((o) => o.ch === ch).flatMap((o) => Object.entries(o.lines).map(([item, l]) => ({ o, item, l })));
            return json(res, 200, { ok: true, at: new Date().toISOString(),
              amazon: [['amazon-order-id', 'order-item-id', 'purchase-date', 'order-status', 'sku', 'quantity'], ...rows('AMAZON').map(({ o, item, l }) => [o.order, item, `${o.day}T12:00:00Z`, l.status, l.sku, String(l.qty)])],
              noon: [['item_nr', 'partner_sku', 'status', 'order_timestamp'], ...rows('NOON').map(({ o, item, l }) => [item, l.sku, l.status, `${o.day.slice(5, 7)}/${o.day.slice(8)}/${o.day.slice(0, 4)} 12:00`])] });
          }
          const u = new URL(url, 'http://x'); const one = /^\/api\/market\/orders\/([^/]+)\/([^/]+)$/.exec(u.pathname);
          if (one) { const o = all.find((x) => x.ch === one[1] && x.order === decodeURIComponent(one[2])); return o ? json(res, 200, { ok: true, order: o }) : json(res, 404, { ok: false, message: 'الأوردر ده مش متسجل.' }); }
          const q = (u.searchParams.get('q') ?? '').toLowerCase(); const ch = u.searchParams.get('ch');
          return json(res, 200, { ok: true, orders: all.filter((o) => (!ch || o.ch === ch) && JSON.stringify([o.order, o.lines]).toLowerCase().includes(q)).sort((a, b) => b.day.localeCompare(a.day))
            .map((o) => ({ ...o, events: o.events.length, lines: Object.entries(o.lines).map(([item, l]) => ({ item, sku: l.sku, qty: l.qty, status: l.status, shipped: l.raw.shipment_timestamp ?? '' })) })) });
        }
        // the operations pages (tickets, attendance, notices, overview …): an in-memory stand-in
        if (/^\/api\/(notices|telegram|push|activity|tickets|attendance|overview|ai|admin\/migrations|admin\/backup)\b/.test(url)) {
          const raw = req.method === 'POST' ? await read(req) : '';
          const r = ops(req.method ?? 'GET', url, raw ? JSON.parse(raw) : {});
          if (r) return json(res, r.status, r.body);
        }
        if (url.startsWith('/api/users')) return json(res, 200, { ok: true, users: (boot.state.users ?? []).map((x: Record<string, unknown>) => ({ ...x, active: x.on, hasPassword: true })), roles: boot.state.roles ?? {} });
        if (url.startsWith('/api/')) return json(res, 404, { ok: false, message: 'not in the local test server' });
        if (url.startsWith('/assets/fonts/')) { const f = path.resolve(__dirname, '../php-app/public', url.slice(1).split('?')[0]); if (fs.existsSync(f)) { res.setHeader('Content-Type', f.endsWith('.css') ? 'text/css' : 'font/woff2'); return res.end(fs.readFileSync(f)); } }
        // the app's own pages are one page
        if (req.method === 'GET' && !url.includes('.') && !url.startsWith('/@') && !url.startsWith('/src/') && !url.startsWith('/node_modules/')) req.url = '/cpanel.html';
        next();
      });
    },
    transformIndexHtml(html) { return html.replace('<!--FEMINI_BOOT-->', `<script>window.FEM_BOOT=${JSON.stringify(srv.bootNow())};</script>`); },
  };
}

// the English version's JSX runtime is the app's own file: bundled as a dependency it would be a second copy that never hears the language
const oneRuntime: Plugin = { name: 'femini-one-runtime', enforce: 'post', config(c) { if (c.optimizeDeps?.include) c.optimizeDeps.include = c.optimizeDeps.include.filter((x) => !x.startsWith('@/')); } };

export default defineConfig({
  root: __dirname,
  plugins: [react({ jsxImportSource: '@/femini/i18n' }), tailwindcss(), fakeServer(), oneRuntime],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  server: { port: 5181, strictPort: true },
});
