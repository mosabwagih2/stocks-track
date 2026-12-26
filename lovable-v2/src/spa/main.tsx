/**
 * The server edition (cPanel): a static single-page build of the same pages, served by php-app after sign-in.
 * The PHP page embeds the whole server state (window.FEM_BOOT) before this script runs, so the app starts with real data.
 * Built with `npm run build:cpanel` into php-app/public/app/.
 */
import '../styles.css';
import { tr } from '@/femini/i18n';
import { useShownLang } from '@/femini/i18n/live';
import { Fragment, StrictMode, useEffect, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Link, Outlet, RouterProvider, createRootRoute, createRoute, createRouter, redirect } from '@tanstack/react-router';
import Shell from '@/femini/components/Shell';
import { ToastProvider } from '@/femini/components/toast';
import Today from '@/femini/pages/Today';
import Stock from '@/femini/pages/Stock';
import Orders from '@/femini/pages/Orders';
import Operations from '@/femini/pages/Operations';
import Ledger from '@/femini/pages/Ledger';
import Insights from '@/femini/pages/Insights';
import Files from '@/femini/pages/Files';
import Settings from '@/femini/pages/Settings';
import Team from '@/femini/pages/Team';
import Late from '@/femini/pages/Late';
import TicketsPage from '@/femini/pages/Tickets';
import Planner from '@/femini/pages/Planner';
import Mfg from '@/femini/pages/Mfg';
import Deliveries from '@/femini/pages/Deliveries';
import MarketPage from '@/femini/pages/MarketPage';
import FacHome from '@/femini/pages/factory/FacHome';
import FacJobs from '@/femini/pages/factory/FacJobs';
import FacPlan from '@/femini/pages/factory/FacPlan';
import FacMaterials from '@/femini/pages/factory/FacMaterials';
import FacModels from '@/femini/pages/factory/FacModels';
import FacClients from '@/femini/pages/factory/FacClients';
import FacPurchasing from '@/femini/pages/factory/FacPurchasing';
import FacSales from '@/femini/pages/factory/FacSales';
import FacWorkers from '@/femini/pages/factory/FacWorkers';
import { serverEdition } from '@/femini/data';
import { seesFactory, seesPlanner } from '@/femini/access';
import { initInstall } from '@/femini/components/InstallApp';
import { FAC_HOME, FAC_NAV } from '@/femini/components/factory/kit';
import { installLatinDigits } from '@/femini/digits';

installLatinDigits();   // digits typed in Arabic go in as English (0-9), in every field

initInstall();

function NotFound() {
  return <div className="grid min-h-[50vh] place-items-center text-center"><div><h1 className="text-2xl font-semibold">الصفحة دي مش موجودة</h1><Link to="/" className="mt-3 inline-block text-accent">ارجع للنهارده</Link></div></div>;
}
function Failed({ error }: { error: unknown }) {
  console.error(error);
  return <div className="grid min-h-[50vh] place-items-center text-center"><div><h1 className="text-xl font-semibold">الصفحة ما اتفتحتش</h1><p className="mt-2 text-sm text-muted">{String((error as Error)?.message ?? error)}</p>{(error as Error)?.stack ? <details className="mx-auto mt-3 max-w-2xl text-start text-xs text-muted"><summary className="cursor-pointer">التفاصيل (ابعتها للدعم)</summary><pre dir="ltr" className="mt-2 overflow-auto whitespace-pre-wrap rounded-lg border p-2 select-all">{location.pathname}{'\n'}{String((error as Error).stack).split('\n').slice(0, 12).join('\n')}</pre></details> : null}<button className="mt-4 rounded-lg border px-4 py-2" onClick={() => location.reload()}>حدّث الصفحة</button></div></div>;
}

/** drawn again from the start when the language changes: no part of the page keeps a text of the old one */
function App() { return <Fragment key={useShownLang()}><ToastProvider><Shell><Outlet /></Shell></ToastProvider></Fragment>; }
const root = createRootRoute({
  component: App,
  notFoundComponent: NotFound,
  errorComponent: Failed,
});
/** the tickets were a tab of Orders: links already sent (notifications, Telegram) open them on their own page, on the same ticket */
const oldTickets = (search: Record<string, unknown>) => { const { tab, ...rest } = search; if (tab === 'tickets') throw redirect({ to: '/tickets', search: rest as never, replace: true }); };
const page = (path: string, C: ComponentType, title: string, enter?: (search: Record<string, unknown>) => void) => createRoute({
  getParentRoute: () => root, path, beforeLoad: ({ search }) => enter?.(search as Record<string, unknown>),
  component: function Page() { useEffect(() => { document.title = tr(`${title} · Fémini Stock`); }, []); return <C />; },
});
/** a factory page; one that is hidden (MFG_PAUSED) sends an old link to the factory's first page */
const facPage = (path: string, C: ComponentType, title: string) => (FAC_NAV.some((n) => n.to === path) ? page(path, C, title)
  : createRoute({ getParentRoute: () => root, path, beforeLoad: () => { throw redirect({ href: FAC_HOME }); } }) as unknown as ReturnType<typeof page>);
const routeTree = root.addChildren([
  page('/', Today, 'اليوم'), page('/stock', Stock, 'المخزون'), page('/orders', Orders, 'الأوردرات', oldTickets), page('/operations', Operations, 'العمليات'),
  page('/ledger', Ledger, 'السجل'), ...(seesPlanner() ? [page('/plan', Planner, 'التخطيط')] : []),
  page('/insights', Insights, 'التحليلات'), page('/files', Files, 'الملفات'), page('/settings', Settings, 'الإعدادات'),
  // server-only pages (php-app/app/src/Ops)
  page('/team', Team, 'الحضور والفريق'), page('/late', Late, 'أوردرات متأخرة'), page('/mfg', Mfg, 'التصنيع'), page('/deliveries', Deliveries, 'توريدات المصنع'), page('/market', MarketPage, 'أمازون ونون'), page('/tickets', TicketsPage, 'التذاكر'),
  // the factory (المصنع / MRP): the admin's alone; for anyone else these addresses do not exist
  ...(seesFactory() ? [
    facPage('/factory', FacHome, 'المصنع'), facPage('/factory/jobs', FacJobs, 'أوامر الشغل'), facPage('/factory/sales', FacSales, 'المبيعات'), facPage('/factory/workers', FacWorkers, 'العمال والجودة'), facPage('/factory/plan', FacPlan, 'التخطيط والاحتياجات'), facPage('/factory/purchasing', FacPurchasing, 'المشتريات والموردين'),
    facPage('/factory/materials', FacMaterials, 'الخامات'), facPage('/factory/models', FacModels, 'الموديلات'), facPage('/factory/clients', FacClients, 'العملاء والحسابات'),
  ] : []),
  // old addresses (and links already sent in notifications): the decisions are on Insights, the ledger in Files (tickets: `oldTickets`)
  createRoute({ getParentRoute: () => root, path: '/desk', beforeLoad: () => { throw redirect({ href: '/insights' }); } }),
  createRoute({ getParentRoute: () => root, path: '/activity', beforeLoad: () => { throw redirect({ to: '/ledger', search: { tab: 'activity' } as never }); } }),
  createRoute({ getParentRoute: () => root, path: '/supplies', beforeLoad: () => { throw redirect({ to: '/stock', search: { view: 'supplies' } as never }); } }),
]);
const router = createRouter({ routeTree, scrollRestoration: true, defaultPreloadStaleTime: 0 });
declare module '@tanstack/react-router' { interface Register { router: typeof router } }

const queryClient = new QueryClient();
/** called by boot.tsx once the language is set (a call, so the build keeps this file: package.json says files have no side effects) */
export const start = () => createRoot(document.getElementById('root')!).render(
  <StrictMode><QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider></StrictMode>,
);
