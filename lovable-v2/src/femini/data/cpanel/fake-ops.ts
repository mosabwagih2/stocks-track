/**
 * LOCAL TEST ONLY (vite.cpanel-dev.config.ts): an in-memory stand-in for the server's operations endpoints
 * (php-app/app/src/Controllers/OpsController.php), so the new pages can be clicked through without PHP.
 * It follows the same answers and the main rules (who may do what, duplicate open tickets, one check in a day);
 * Telegram, phone push and the fingerprint are not available here.
 */
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
interface U { id: string; name: string; role: string; perms: string[] }

const TYPES = { return: 'مرتجع', shipping: 'مشكلة شحن', lost: 'قطعة مفقودة', damaged: 'قطعة تالفة', wrong: 'قطعة غلط', customer: 'طلب عميل', other: 'حاجة تانية' };
const SECTIONS = { return: 'مرتجع عملاء', delivery: 'توريد المصنع', shop: 'توريد المحل', market: 'أمازون ونون', order: 'أوردر فيندور', other: 'عام' };
/** Tickets::sectionOf (the server knows a noon order from the orders kept from the sheet; here by its shape) */
const sectionOf = (t: Json) => { const title = String(t.title ?? ''); const refs = (t.refs ?? []) as string[];
  return title.startsWith('فرق في توريد المحل') ? 'shop' : title.startsWith('فرق في التوريد') ? 'delivery' : refs.some((r) => /^(\d{3}-\d{7}-\d{7}|N[A-Z]{2,5}\d{8,}[A-Z0-9-]*)$/.test(r)) ? 'market' : t.type === 'return' ? 'return' : refs.length ? 'order' : 'other'; };
const FOLLOW = { courier: 'شركة الشحن', warehouse: 'المخزن', factory: 'المصنع', cs: 'خدمة العملاء', shop: 'المحل', other: 'مكان تاني' };
const OUTCOMES = { solved: 'اتحلّت', replaced: 'اتبدّلت القطعة', back_stock: 'القطعة رجعت المخزن', compensated: 'اتعوّضنا', lost: 'اتأكد إنها ضاعت', cancelled: 'اتلغت', none: 'من غير إجراء', with_customer: 'طلعت مع العميل (تسليم جزئي)' };
const NEW_TYPES = ['lost', 'wrong', 'damaged', 'shipping', 'other']; const CLOSE_WITH = ['back_stock', 'with_customer', 'compensated', 'lost', 'solved'];

export function createFakeOps(user: U, people: { id: string; name: string }[], seed: Json[] = []) {
  const admin = user.role === 'admin' || user.perms.includes('*');
  const can = (p: string) => admin || user.perms.includes(p);
  const now = () => new Date().toISOString();
  const day = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
  const hhmm = () => new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' });
  const notices: Json[] = [{ id: 1, kind: 'test', title: 'السيرفر التجريبي شغّال', body: 'التنبيهات هنا تجريبية.', url: '/desk', at: now(), seen: false }];
  const tickets: Json[] = [...seed];
  const att: Json[] = [];
  const sessions = new Map<string, Json>();
  const keys: Json[] = [];
  let targets: Json = {};
  let settings: Json = { people: [], def: { start: '10:00', end: '18:00', off: [5], grace: 15 }, per: {}, bio: { mode: 'off', users: [] }, place: { lat: null, lng: null, radius: 150, mode: 'off' } };
  const err = (status: number, error: string, message: string, extra: Json = {}) => ({ status, body: { ok: false, error, message, ...extra } });
  const ok = (body: Json, status = 200) => ({ status, body: { ok: true, ...body } });
  const name = (id: string) => people.find((p) => p.id === id)?.name ?? id;
  const me = () => {
    const today = att.find((a) => a.user === user.id && a.day === day()) ?? null;
    return { tracked: !settings.people.length || settings.people.includes(user.id), plan: settings.per[user.id] ?? settings.def, bio: false, hasDevice: false, today, open: !!today?.in && !today?.out };
  };
  const ticketsData = () => ({
    list: tickets.filter((t) => can('tickets') || t.openedBy === user.id || t.owner === user.id).map((t): Json => ({ ...t, section: t.section ?? sectionOf(t) })), types: TYPES, follow: FOLLOW, outcomes: OUTCOMES, sections: SECTIONS, newTypes: NEW_TYPES, closeWith: CLOSE_WITH,
    manager: can('tickets'), canOpen: true, people,
  });

  return function handle(method: string, url: string, body: Json): { status: number; body: Json } | null {
    const u = new URL(url, 'http://x'); const p = u.pathname; const q = u.searchParams;
    if (p === '/api/notices') {
      if (method === 'POST') notices.forEach((n) => (n.seen = true));
      return ok({ list: notices, unread: notices.filter((n) => !n.seen).length });
    }
    if (p === '/api/telegram') return ok({ configured: false, linked: false, name: '', bot: '', hookSet: false });
    if (p === '/api/push') return method === 'GET' ? ok({ publicKey: '', devices: [] }) : err(409, 'local', 'إشعارات الموبايل مش متاحة في السيرفر التجريبي.');
    if (p === '/api/activity') {
      if (method === 'POST') {
        const s = sessions.get(body.sid) ?? { sid: body.sid, user: user.id, name: user.name, device: 'هذا الجهاز', ip: '127.0.0.1', start: now(), events: [] };
        s.last = now(); s.active = Math.max(s.active ?? 0, body.active ?? 0); s.events.push(...(body.ev ?? [])); s.n = s.events.length; sessions.set(body.sid, s);
        return ok({});
      }
      if (!can('team')) return err(403, 'forbidden', 'دورك مش بيسمح بالإجراء ده.');
      return ok({ sessions: [...sessions.values()], users: people });
    }
    if (p === '/api/tickets') {
      if (method === 'GET') { const st = q.get('status'); const d = ticketsData(); return ok({ ...d, list: d.list.filter((t) => !st || t.status === st) }); }
      if (body.action === 'create') {
        const t = body.t ?? {}; const refs: string[] = String(t.refs ?? '').toUpperCase().match(/[A-Z0-9-]{2,40}/g) ?? [];
        const dup = tickets.find((x) => x.status === 'open' && x.refs.some((r: string) => refs.includes(r)));
        if (dup && !body.force) return err(409, 'duplicate', `الأوردر عليه تذكرة مفتوحة بالفعل (${dup.no}).`, { dup });
        if (t.section && !(t.section in SECTIONS)) return err(422, 'bad_section', 'اختار القسم من القايمة.');
        const id = tickets.length + 1;
        const owner = t.owner || user.id;
        const row = { id, no: `TKT-${String(id).padStart(4, '0')}`, type: t.type, section: t.section || sectionOf({ ...t, refs }), status: 'open', title: t.title || `${(TYPES as Json)[t.type]} · ${refs.join(' ')}`, refs: [...new Set(refs)], follow: t.follow, outcome: null,
          openedBy: user.id, openedByName: user.name, owner, ownerName: name(owner), createdAt: now(), updatedAt: now(), closedAt: null, timeline: [{ t: now(), by: user.name, kind: 'open', text: t.text ?? '', files: t.files ?? [] }] };
        tickets.unshift(row); return ok({ ticket: row }, 201);
      }
      const t = tickets.find((x) => x.id === body.id); if (!t) return err(404, 'not_found', 'التذكرة مش موجودة.');
      const e: Json = { t: now(), by: user.name, kind: body.action };
      if (body.action === 'update') e.text = body.text;
      if (body.action === 'follow') { t.follow = body.follow; e.text = `بقت متابعة مع: ${(FOLLOW as Json)[body.follow]}`; }
      if (body.action === 'owner') { t.owner = body.owner; t.ownerName = name(body.owner); e.text = `بقى بيتابعها: ${t.ownerName}`; }
      if (body.action === 'close') { if (!(body.outcome in OUTCOMES)) return err(422, 'bad_outcome', 'اختار النتيجة.'); t.status = 'closed'; t.outcome = body.outcome; t.closedAt = now(); e.text = (OUTCOMES as Json)[body.outcome] + (body.note ? ` · ${body.note}` : ''); }
      if (body.action === 'reopen') { if (!body.reason) return err(422, 'reason', 'اكتب سبب إعادة الفتح.'); t.status = 'open'; t.outcome = null; t.closedAt = null; e.text = `اتفتحت تاني: ${body.reason}`; }
      t.timeline.push(e); t.updatedAt = now(); return ok({ ticket: t });
    }
    if (p === '/api/attendance') {
      if (method === 'GET') {
        const mine = can('team') ? att : att.filter((a) => a.user === user.id);
        const ids = can('team') ? people.map((x) => x.id) : [user.id];
        const totals = ids.map((id) => ({ user: id, name: name(id), days: mine.filter((a) => a.user === id && a.in).length, late: mine.filter((a) => a.user === id && a.late).length, lateMin: 0, early: 0, absent: 0, worked: 0, bio: 0, plan: settings.per[id] ?? settings.def }));
        return ok({ me: me(), manager: can('team'), days: mine, absent: [], totals, today: day(), ...(can('team') ? { settings, devices: [], seen: [...sessions.values()].map((x) => ({ user: x.user, name: x.name, device: x.device, first: x.start, last: x.last, times: 1, ips: 1 })) } : { devices: [] }) });
      }
      if (body.action === 'in') {
        if (att.some((a) => a.user === user.id && a.day === day() && a.in)) return err(409, 'already_in', 'إنت مسجّل حضور النهارده.');
        const rec = { user: user.id, name: user.name, day: day(), in: hhmm(), out: null, inBio: false, outBio: false, plan: '', late: 0, early: 0, note: '', fixed: false, worked: null };
        att.push(rec); return ok({ msg: `اتسجّل حضورك الساعة ${rec.in}.`, rec, me: me() });
      }
      if (body.action === 'out') {
        const rec = att.find((a) => a.user === user.id && a.day === day() && a.in && !a.out); if (!rec) return err(409, 'not_in', 'سجّل حضور الأول.');
        rec.out = hhmm(); return ok({ msg: `اتسجّل انصرافك الساعة ${rec.out}.`, rec, me: me() });
      }
      if (body.action === 'where') return ok({ at: null, track: false });
      if (body.action === 'settings') { if (!can('team')) return err(403, 'forbidden', 'دورك مش بيسمح.'); settings = body.settings; return ok({ settings }); }
      if (body.action === 'fix') { const rec = att.find((a) => a.user === body.user && a.day === body.day) ?? (att.push({ user: body.user, name: name(body.user), day: body.day }), att[att.length - 1]); Object.assign(rec, { in: body.in || null, out: body.out || null, note: body.note, fixed: true }); return ok({ rec }); }
      return err(409, 'local', 'البصمة مش متاحة في السيرفر التجريبي.');
    }
    if (p === '/api/overview') {
      const open = tickets.filter((t) => t.status === 'open');
      return ok({
        tickets: { open: open.length, mine: open.filter((t) => t.owner === user.id).length, stale: 0, oldestDays: 0 }, attendance: me(), targets, telegram: { configured: false, linked: false, name: '', bot: '' },
        ...(can('team') ? { team: { in: att.filter((a) => a.day === day() && a.in).length, late: 0, tracked: people.length, out: att.filter((a) => a.day === day() && a.out).length } } : {}),
        ...(admin ? { admin: { pending: [], commit: 'local', backup: { last: null, daily: 0, newest: null }, cron: 0, telegramReady: false } } : {}),
      });
    }
    if (p === '/api/overview/targets') { targets = body.targets ?? {}; return ok({ targets }); }
    if (p === '/api/ai') {
      if (method === 'GET') return ok({ keys, base: 'http://localhost/api/mcp/' });
      if (body.action === 'create') { keys.unshift({ id: keys.length + 1, label: body.label || 'رابط', by: user.name, createdAt: now(), lastAt: null }); return ok({ url: 'http://localhost/api/mcp/fmk_local_test_only', keys }); }
      if (body.action === 'revoke') { const i = keys.findIndex((k) => k.id === body.id); if (i >= 0) keys.splice(i, 1); return ok({ keys }); }
    }
    if (p === '/api/admin/migrations') return ok({ pending: [], commit: 'local', applied: [] });
    if (p === '/api/admin/backup') return ok({ points: [] });
    return null;
  };
}
