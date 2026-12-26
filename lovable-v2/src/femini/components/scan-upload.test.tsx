import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { UploadSheet } from './OrderSheets';
import { cairoToday } from '@/femini/domain/dates';
import type { Derived } from '@/femini/hooks/data';

vi.mock('@/femini/hooks/data', async (o) => ({ ...(await o<object>()), useAct: () => async (f: () => unknown) => f() }));
vi.mock('@/femini/router', async (o) => ({ ...(await o<object>()), useNavigate: () => () => {}, Link: ({ children }: { children: unknown }) => children }));
afterEach(cleanup);

const today = cairoToday(); const dmy = (x: string) => x.split('-').reverse().join('-');
const d = { today, snap: { orders: [], archivedPickups: [], pickups: [], skus: [], balances: {}, colors: [] }, orderMap: new Map(), archivedOrders: new Map(), skuMap: new Map(), modelMap: new Map() } as unknown as Derived;
const csv = (name: string, text: string) => Object.assign(new File([text], name, { type: 'text/csv' }), { text: async () => text });   // jsdom's File has no text()
const TYPED = 'شيت سكان,,\nالتاريخ: 02-01-2026,,\nعدد الأوردرات: 3,,\nم,الكود,ملاحظات\n1,ab1234,كلام\n2,cd5678,\n';
const QR = 'DATE,QUANTITY,NAME,CODECONTENT,CODETYPE\n2026-12-13 17:56:35 +0200,1,"","cj3325",6\n';

describe('the scan upload', () => {
  it('takes the day from the typed sheet, warns on a missing order, and does not keep that day for the next file', async () => {
    render(<UploadSheet d={d} mode="scan" onClose={() => {}} />);
    const put = (f: File) => fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [f] } });
    put(csv('typed.csv', TYPED));
    await waitFor(() => expect(document.body.textContent).toContain('مقترح من الشيت نفسه')); expect(document.body.textContent).toMatch(/هيتسجل على يوم .?02-01-2026/); expect(document.body.textContent).toMatch(/مكتوب فيه 3 أوردر، واللي اتقرا منه 2/);
    expect(screen.getByText(/كلام/)).toBeTruthy();
    put(csv('QRbot.csv', QR));
    await waitFor(() => expect(document.body.textContent).toContain('cj3325')); expect(document.body.textContent).not.toContain('02-01-2026'); expect(document.body.textContent).not.toContain('هيتسجل على يوم');
  });
  it('suggests the day in the file name; a day picked by hand wins, before the file or after it', async () => {
    const put = (f: File) => fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [f] } }); const text = () => document.body.textContent!.replace(/[\u2066-\u2069]/g, '');
    const pick = (v: string) => { const i = document.querySelector<HTMLInputElement>('[data-day] input, input[inputmode="numeric"], input[type="date"]')!; fireEvent.change(i, { target: { value: i.type === 'date' ? v : dmy(v) } }); fireEvent.blur(i); };
    render(<UploadSheet d={d} mode="scan" onClose={() => {}} />);
    put(csv('QRbot_202601031643455.csv', QR)); await waitFor(() => expect(text()).toContain('(03-01-2026) مقترح من اسم الملف')); expect(text()).toContain('هيتسجل على يوم 03-01-2026');
    pick('2026-01-05'); await waitFor(() => expect(text()).toContain('هيتسجل على يوم 05-01-2026')); expect(text()).toContain('وإنت اخترت 05-01-2026');
    put(csv('شيت سكان 02-01-2026.csv', TYPED)); await waitFor(() => expect(text()).toContain('هيتسجل على يوم 02-01-2026')); cleanup();   // the next file is on its own day
    render(<UploadSheet d={d} mode="scan" onClose={() => {}} />); pick('2026-01-05'); await waitFor(() => expect(text()).toContain('هيتسجل على يوم 05-01-2026'));
    put(csv('QRbot_202601031643455.csv', QR)); await waitFor(() => expect(text()).toContain('وإنت اخترت 05-01-2026')); expect(text()).toContain('هيتسجل على يوم 05-01-2026');
    fireEvent.click(screen.getByRole('button', { name: /استخدم/ })); await waitFor(() => expect(text()).toContain('هيتسجل على يوم 03-01-2026')); cleanup();
    render(<UploadSheet d={d} mode="scan" onClose={() => {}} />); put(csv('شيت 04-01-2026.csv', TYPED)); await waitFor(() => expect(text()).toContain('والمكتوب جوه الشيت 02-01-2026'));
  });
});
