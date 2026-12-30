import { answersFix } from './DeliveryFix';
import { LangSwitch } from './LangSwitch';
import logo from '@/femini/assets/femini-logo.png';
import { approvesReturns, canSwap, seesActivity, seesCollections, seesFactory, swapSide, seesPlanner } from '@/femini/access';
import { FAC_HOME, FAC_NAV } from '@/femini/components/factory/kit';
import { Notifications } from '@/femini/components/Notifications';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useRouter, useRouterState } from '@tanstack/react-router';
import { whenIdle } from '@/femini/components/Deferred';
import { AlarmClock, BarChart3, Boxes, Factory, ClipboardList, FileText, Package, ReceiptText, Truck, ShoppingBag, Search, Settings as Cog, LayoutGrid, Menu, PanelRightClose, PanelRightOpen, UserCheck, LifeBuoy, TrendingUp, X } from 'lucide-react';
import { serverEdition } from '@/femini/data';
import { can, type TicketsData } from '@/femini/data/cpanel/ops';
import { useServer } from '@/femini/hooks/ops';
import { CommandPalette, openPalette } from '@/femini/components/CommandPalette';
import { useActivityReport } from '@/femini/components/ActivityReport';
import { QuickStock } from '@/femini/components/QuickStock';
import { useSwipeMenu } from '@/femini/components/useSwipeMenu';
import { lockPage, resetPageLock } from '@/femini/components/ui';
import { useWorkplacePing } from '@/femini/components/WorkplacePing';
import { savesData, usePhotoPack } from './photoPack';
import { useDerived, useLiveSync } from '@/femini/hooks/data';
import { useMarketAutoPost } from '@/femini/hooks/market';
import { useInboxAutoSettle } from '@/femini/hooks/inbox';
import { qty } from '@/femini/domain/ledger';
import { lateDays } from '@/femini/domain/warehouseDay';
import { LateDot } from '@/femini/components/LateDot';
import { dayLabel } from '@/femini/domain/dates';
import { startAccount } from '@/femini/data/account';
import { isFactoryOnly, useFreeSizeFix, useMfgAuto } from '@/femini/hooks/mfg';
import { mfgId } from '@/femini/domain/mfg';

type NavItem = { to: string; label: string; icon: typeof Boxes };
const MFG_NAV: NavItem = { to: '/mfg', label: 'التصنيع', icon: Factory };
const DELIVERIES_NAV: NavItem = { to: '/deliveries', label: 'توريدات المصنع', icon: Truck };
/** pages that need the server (php-app/app/src/Ops) */
const onServer = (...n: NavItem[]) => (serverEdition ? n : []);
/** an account that holds only the factory's permission (role «المصنع») */
const factoryOnly = isFactoryOnly();
/** The side menu, in the order the owner chose: Today, the stock and the operations first, the files and the ledger last. */
const MENU: NavItem[] = factoryOnly ? [MFG_NAV, DELIVERIES_NAV] : [
  { to: '/', label: 'اليوم', icon: LayoutGrid },
  { to: '/stock', label: 'المخزون', icon: Boxes },
  { to: '/operations', label: 'العمليات', icon: ClipboardList },
  DELIVERIES_NAV,
  // looks forward (domain/planner.ts): what will run out, what to order, what if
  ...(serverEdition && seesPlanner() ? [{ to: '/plan', label: 'التخطيط', icon: TrendingUp }] : []),
  // production orders: one a day, made by the system after the pickup; the factory's account sees only this page
  ...onServer(MFG_NAV),
  { to: '/insights', label: 'التحليلات', icon: BarChart3 },
  { to: '/market', label: 'أمازون ونون', icon: ShoppingBag },
  { to: '/orders', label: 'الأوردرات', icon: Package },
  ...onServer(
    // open orders from an earlier pickup, with their number always in view (the same list as Today's «متأخر من أيام سابقة»)
    { to: '/late', label: 'أوردرات متأخرة', icon: AlarmClock },
    // tickets on orders with a problem (a return to follow, a shipping problem …)
    { to: '/tickets', label: 'التذاكر', icon: LifeBuoy },
    { to: '/team', label: 'الحضور والفريق', icon: UserCheck }),
  { to: '/files', label: 'الملفات', icon: FileText },
  { to: '/ledger', label: 'السجل', icon: ReceiptText },   // the activity log is a tab in it
  { to: '/settings', label: 'الإعدادات', icon: Cog },
];

/** the factory (المصنع / MRP): its own menu, behind the switch at the top of the side menu */
const FAC_MENU: NavItem[] = seesFactory() ? [...FAC_NAV] : [];
const ALL_MENU: NavItem[] = [...MENU, ...FAC_MENU];
/** the side menu shrunk to icons: every item is the same square, so all the icons sit on one line */
const MINI_ITEM = 'md:size-10 md:shrink-0 md:justify-center md:gap-0 md:p-0';

export default function Shell({ children }: { children: ReactNode }) {
  useEffect(() => startAccount(), []);   // the signed-in account's name is who did each operation
  useActivityReport();   // server edition: the activity log (when, how long, what was done)
  useWorkplacePing();    // server edition: "far from the workplace" while checked in
  // Numbers and dates in English digits everywhere: the page is Arabic, so the browser would draw number and date fields
  // in Arabic-Indic digits (١، ٠٨/١١/٢٠٢٦). Those fields get an English (day/month/year) language of their own.
  useEffect(() => {
    const SEL = 'input[type=number], input[type=date], input[type=time], input[type=datetime-local], input[type=month]';
    const fix = (root: ParentNode) => root.querySelectorAll<HTMLInputElement>(SEL).forEach((el) => { if (el.lang !== 'en-GB') el.lang = 'en-GB'; });
    fix(document);
    const mo = new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) if (n instanceof Element) { if (n.matches(SEL)) (n as HTMLInputElement).lang = 'en-GB'; fix(n); } });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);
  const { d } = useDerived(); usePhotoPack(savesData() ? null : d);   // the small photos come once, in one request, before a form needs them
  useMarketAutoPost(d);   // Amazon / noon lines that left go out of the stock by themselves
  useInboxAutoSettle(factoryOnly ? null : d);   // the admin's page records the settlement sheets that came from WhatsApp
  useLiveSync();   // everyone's changes show up on every open page by itself
  useFreeSizeFix(factoryOnly ? null : d);   // the five-piece bundle is one size (FREE SIZE) whatever the order says
  useMfgAuto(factoryOnly ? null : d);   // the day's production order, made by itself after the day's pickup
  const path = useRouterState({ select: (state) => state.location.pathname });
  // safety net: on a new page with nothing open over it, the page always scrolls (a lock can never outlive its sheet)
  useEffect(() => { const t = setTimeout(() => { if (!document.querySelector('[aria-modal="true"]') && !document.querySelector('nav[data-rail].visible')) resetPageLock(); }, 400); return () => clearTimeout(t); }, [path]);
  const isToday = path === '/';
  const [menu, setMenu] = useState(false);
  const navRef = useRef<HTMLElement>(null); const backRef = useRef<HTMLDivElement>(null);
  useSwipeMenu(menu, setMenu, navRef, backRef);
  // phone, menu open: only the menu scrolls; the page under it stays where it was (also on iPhone, where overflow alone
  // does not hold the page: a touch on the backdrop cannot scroll it)
  useEffect(() => {
    if (!menu || !window.matchMedia('(max-width: 767px)').matches) return;
    const release = lockPage();
    const b = backRef.current; const stop = (e: TouchEvent) => e.preventDefault();
    b?.addEventListener('touchmove', stop, { passive: false });
    return () => { release(); b?.removeEventListener('touchmove', stop); };
  }, [menu]);   // phone: drag right → left to open the menu, left → right to close it
  // desktop: the side menu can shrink to icons only (remembered on this device)
  const [mini, setMiniState] = useState(() => { try { return localStorage.getItem('femini-rail') === 'mini'; } catch { return false; } });
  const setMini = (v: boolean) => { setMiniState(v); try { localStorage.setItem('femini-rail', v ? 'mini' : 'full'); } catch { /* private mode */ } };
  useEffect(() => setMenu(false), [path]);   // a choice in the phone menu closes it
  const routerNav = useRouter();
  useEffect(() => { if (factoryOnly && path !== '/mfg' && path !== '/deliveries' && path !== '/settings' && !(FAC_MENU.length && path.startsWith('/factory'))) void routerNav.navigate({ to: '/mfg' as never }); }, [path, routerNav]);   // the factory sees only its page (and its own account in Settings)
  // the side menu shows one part at a time: the warehouse (المخزن) or the factory (المصنع)
  const inFactory = FAC_MENU.length > 0 && path.startsWith('/factory');
  const shown = inFactory ? FAC_MENU : MENU;
  const current = [...FAC_MENU].reverse().find((n) => path === n.to || path.startsWith(`${n.to}/`)) ?? MENU.find((n) => (n.to === '/' ? path === '/' : path.startsWith(n.to)));
  const router = useRouter();
  // Like the original app (all views ready in one page): preload every section's code once the app is idle,
  // so the first click on a section never waits for its files to download.
  useEffect(() => {
    let i = 0;
    let stop = false;
    const next = () => {
      const item = ALL_MENU[i++];
      if (!item || stop) return;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      router.preloadRoute({ to: item.to as any }).catch(() => {}).finally(() => whenIdle(next));
    };
    const cancel = whenIdle(next, 1500);
    return () => { stop = true; cancel(); };
  }, [router]);
  useEffect(() => {
    document.documentElement.classList.remove('dark');
    try { localStorage.removeItem('femini-theme'); } catch { /* private mode */ }
  }, []);
  // open tickets the user can see (the server lists only theirs, all for a manager): a count on التذاكر, every 2 minutes
  const openTickets = useServer<TicketsData>(serverEdition && !factoryOnly ? '/api/tickets?status=open' : null, 120000).data?.list.filter((t) => t.status === 'open').length ?? 0;
  const late = useMemo(() => (d && seesCollections() ? lateDays(d.snap, d.today) : null), [d]);   // days that stayed open too long: a dot on التحليلات
  const badge: Record<string, number> = {};
  if (d) {
    badge['/orders'] = d.blocked.size;
    // returns waiting for approval, and the other side's size-swap requests
    if (serverEdition) badge['/operations'] = (d.snap.drafts ?? []).filter((x) => { const r = x.hdr.review as { state?: string; side?: string } | undefined; return r?.state === 'pending' && (x.type === 'RTN' ? approvesReturns() && !x.hdr.mk : x.type === 'SWP' && canSwap() && !!r.side && r.side !== swapSide()); }).length;
    if (serverEdition && approvesReturns()) badge['/market'] = (d.snap.mkposts ?? []).filter((p) => !p.ret && p.count?.state === 'pending').length;   // Amazon / noon returns counted, waiting for approval
    badge['/late'] = d.late.length;
    if (serverEdition) badge['/tickets'] = openTickets;
    if (!serverEdition || can('receive')) badge['/deliveries'] = (d.snap.deliveries ?? []).filter((x) => x.status === 'sent').length;   // deliveries waiting to be received
    badge['/deliveries'] = (badge['/deliveries'] ?? 0) + (d.snap.deliveries ?? []).filter(answersFix).length;   // objections waiting for the factory's answer
    if (serverEdition) badge['/mfg'] = d.snap.mfg.some((o) => o.id === mfgId(d.today) && o.status === 'new') ? 1 : 0;   // today's order, not started yet
    badge['/stock'] = d.snap.skus.filter((s) => qty(d.snap.balances, s.id, 'READY') < 0).length;
  }
  return (
    <div className={`min-h-screen md:grid ${mini ? 'md:grid-cols-[76px_minmax(0,1fr)]' : 'md:grid-cols-[248px_minmax(0,1fr)]'} print:block`}>
      {/* phone: the menu slides in from the right edge over a backdrop that fades in, and slides back out (300ms) */}
      <div ref={backRef} className={`fixed inset-0 z-40 bg-black/40 transition-opacity duration-[260ms] ease-out md:hidden print:hidden ${menu ? 'opacity-100' : 'pointer-events-none opacity-0'}`} onClick={() => setMenu(false)} aria-hidden="true" />
      <nav ref={navRef} data-rail aria-label="التنقل" className={`print:hidden fixed inset-y-0 start-0 z-50 flex w-72 max-w-[85vw] flex-col gap-0.5 overflow-y-auto overscroll-contain border-e border-line bg-rail p-4 shadow-xl transition-[translate,visibility] duration-[260ms] ease-[cubic-bezier(.32,.72,0,1)] motion-reduce:transition-none md:sticky md:top-0 md:z-auto md:visible md:h-screen md:w-auto md:max-w-none md:translate-x-0 md:shadow-none ${mini ? 'md:items-center md:px-1 md:[scrollbar-color:var(--line2)_transparent] md:[scrollbar-gutter:stable_both-edges] md:[scrollbar-width:thin]' : ''} ${menu ? 'visible translate-x-0' : 'invisible translate-x-full max-md:ltr:-translate-x-full'}`}>
        <div className={`mb-5 flex items-center justify-between gap-2 px-2 pt-1 ${mini ? 'md:justify-center md:px-0' : ''}`}>
          {/* the logo opens the home page (اليوم); whoever has the production order only goes to it, as the switch below does */}
          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
          <Link to={(factoryOnly ? '/mfg' : '/') as any} onClick={() => setMenu(false)} aria-label="الصفحة الرئيسية" title="الصفحة الرئيسية" className="flex items-center gap-2 rounded-lg">
            <img src={logo} alt="" width={28} height={28} className="h-7 w-auto object-contain" />
            <b className={`font-display text-[15px] font-semibold tracking-tight text-on-rail ${mini ? 'md:hidden' : ''}`} dir="ltr">Femini inventory</b>
          </Link>
          <button type="button" className="rounded-lg p-1.5 text-rail-mute hover:bg-lav md:hidden" onClick={() => setMenu(false)} aria-label="اقفل القائمة"><X className="size-5" /></button>
        </div>
        {FAC_MENU.length > 0 && (
          <div role="tablist" aria-label="الجزء" className={`mb-3 grid grid-cols-2 gap-1 rounded-xl border border-line bg-surface p-1 ${mini ? 'md:w-10 md:shrink-0 md:grid-cols-1 md:p-[3px]' : ''}`}>
            {([[false, factoryOnly ? '/mfg' : '/', 'المخزن', Boxes], [true, FAC_HOME, 'المصنع', Factory]] as const).map(([fac, to, label, Icon]) => (
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              <Link key={label} to={to as any} role="tab" aria-selected={inFactory === fac} title={mini ? label : undefined}
                className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 ltr:px-1 text-[13px] font-semibold transition ${mini ? 'md:h-8 md:px-0' : ''} ${inFactory === fac ? 'bg-accent text-on-accent shadow-sm' : 'text-rail-mute hover:bg-lav hover:text-on-rail'}`}>
                <Icon className="size-4 shrink-0" strokeWidth={1.8} /><span className={mini ? 'md:sr-only' : ''}>{label}</span>
              </Link>
            ))}
          </div>
        )}
        <span className={`mb-1 px-3 text-[11px] font-semibold tracking-wide text-rail-mute ${mini ? 'md:hidden' : ''}`}>{inFactory ? 'المصنع' : 'القائمة'}</span>
        {shown.filter((n) => n.to !== '/settings').map(({ to, label, icon: Icon }) => (
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          <Link key={to} to={to as any} preload="intent" activeOptions={{ exact: to === '/' || to === '/factory' }} title={mini ? label : undefined}
            className={`group relative flex flex-row items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-rail-mute transition hover:bg-lav hover:text-on-rail data-[status=active]:bg-accent-soft data-[status=active]:text-accent ${mini ? MINI_ITEM : ''}`}>
            <Icon className="size-[18px] shrink-0" strokeWidth={1.8} />
            <span className={mini ? 'md:sr-only' : ''}>{label}</span>
            {to === '/insights' && late ? <LateDot level={late.level} late={late.late} className={`ms-auto ${mini ? 'md:absolute md:end-1 md:top-1' : ''}`} /> : null}
            {badge[to] ? <span key={badge[to]} className={`pop-in ms-auto rounded-full bg-scrap px-1.5 py-0.5 font-mono text-[10px] leading-none font-semibold text-on-accent ${mini ? 'md:absolute md:-end-1.5 md:-top-0.5 md:px-1 md:text-[9px] md:ring-2 md:ring-rail' : ''}`}>{badge[to]}</span> : null}
          </Link>
        ))}
        <div className="flex-1" />
        <LangSwitch mini={mini} />
        <Link to="/settings" preload="intent"
          className={`mt-2 flex flex-row items-center gap-3 rounded-xl border border-line px-3 py-2.5 text-sm font-medium text-rail-mute transition hover:bg-lav hover:text-on-rail data-[status=active]:bg-accent-soft data-[status=active]:text-accent ${mini ? MINI_ITEM : ''}`}>
          <Cog className="size-[18px] shrink-0" strokeWidth={1.8} /><span className={mini ? 'md:sr-only' : ''}>الإعدادات</span>
        </Link>
      </nav>
      <div className="min-w-0">
        <header className="print:hidden sticky top-0 z-20 flex items-center gap-3 border-b border-line bg-page/80 px-4 py-3 backdrop-blur md:px-8">
          <button type="button" className="hidden size-10 place-items-center rounded-xl border border-line bg-surface text-ink transition hover:bg-lav md:grid" onClick={() => setMini(!mini)} aria-label={mini ? 'افتح القائمة الجانبية' : 'صغّر القائمة الجانبية'} title={mini ? 'افتح القائمة' : 'صغّر القائمة'}>
            {mini ? <PanelRightOpen className="size-5" strokeWidth={1.8} /> : <PanelRightClose className="size-5" strokeWidth={1.8} />}
          </button>
          <button type="button" className="relative -ms-1 rounded-lg p-1.5 hover:bg-lav md:hidden" onClick={() => setMenu(true)} aria-label="افتح القائمة" aria-expanded={menu}>
            <Menu className="size-6" />
            {Object.values(badge).some(Boolean) && <i className="absolute end-1 top-1 size-2 rounded-full bg-scrap" />}
          </button>
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            {isToday ? <h1 className="font-display text-lg font-semibold">اليوم</h1> : current && <b className="font-display text-base font-semibold md:hidden">{current.label}</b>}
            <span className="text-sm text-muted">{d ? dayLabel(d.today) : ' '}</span>
          </div>
          <div className="ms-auto flex items-center gap-2">
            <button type="button" onClick={openPalette} className="flex h-10 items-center gap-2 rounded-xl border border-line bg-surface px-3 text-sm text-muted transition hover:bg-lav" aria-label="بحث سريع (Ctrl+K)" title="بحث سريع (Ctrl+K)">
              <Search className="size-4" /><span className="hidden lg:inline">بحث</span><kbd className="hidden rounded border border-line px-1 font-mono text-[10px] lg:inline" dir="ltr">Ctrl K</kbd>
            </button>
            {d && !factoryOnly && <QuickStock d={d} />}
            <Notifications key={String(inFactory)} factory={inFactory} />
          </div>
          <CommandPalette items={[...ALL_MENU.map((n) => ({ to: n.to, label: n.to.startsWith('/factory') ? `المصنع › ${n.label}` : n.label })), ...(seesActivity() ? [{ to: '/ledger?tab=activity', label: 'السجل › سجل النشاط' }] : [])]} />
        </header>
        <main className="mx-auto max-w-[1320px] px-4 pt-6 pb-12 md:px-8 md:pb-14 print:max-w-none print:p-0">{children}</main>
      </div>
    </div>
  );
}
