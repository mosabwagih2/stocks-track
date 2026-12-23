import { useEffect, useState } from 'react';
import { Bell, Bot, Copy, Database, DatabaseBackup, Send, Smartphone, Trash2 } from 'lucide-react';
import { Alert, Button, Card, Field, Pill } from './ui';
import { useToast } from './toast';
import { useServer } from '@/femini/hooks/ops';
import {
  fmtDateTime, isAdminUser, opsApi, pushDisable, pushEnable, pushOnThisDevice, pushSupported, type AiKey, type Overview,
} from '@/femini/data/cpanel/ops';

/** Server edition, Settings: Telegram, phone notifications, and for the admin: backups now, database updates, AI link. */
export function OpsSettings() {
  const admin = isAdminUser();
  return (
    <>
      <TelegramCard admin={admin} />
      <PushCard />
      {admin && <ServerCard />}
      {admin && <AiCard />}
    </>
  );
}

export function TelegramCard({ admin }: { admin: boolean }) {
  const { data, reload } = useServer<{ configured: boolean; linked: boolean; name: string; bot: string; hookSet: boolean }>('/api/telegram');
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const toast = useToast();
  const act = async (action: string) => {
    setErr(''); setBusy(true);
    try {
      const r = await opsApi<{ url?: string; set?: boolean; message?: string }>('POST', '/api/telegram', { action });
      if (action === 'link' && r.url) window.open(r.url, '_blank', 'noopener');
      if (action === 'setup') toast(r.set ?'البوت اتفعّل على الموقع' : `ما اتفعّلش: ${r.message ?? ''}`);
      if (action === 'test') toast('اتبعتت رسالة تجربة');
      await reload();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Card title={<span className="flex items-center gap-2"><Send className="size-4" /> تليجرام</span>}>
      {!data ? <p className="text-sm text-muted">…</p> : !data.configured ? (
        <p className="text-sm text-muted">{admin ? 'البوت لسه مش متظبط. اعمل بوت من @BotFather وحط التوكن في config.php على السيرفر (telegram › token).' : 'تليجرام لسه مش متفعّل على السيرفر. كلّم المدير.'}</p>
      ) : (
        <div className="grid gap-3 text-sm">
          <p>التنبيهات (تذاكر، تأخير، نسخة احتياطية…) توصلك على تليجرام، وتقدر تسجّل حضور وانصراف من زراير البوت <span dir="ltr">@{data.bot}</span>.</p>
          {data.linked ? (
            <div className="flex flex-wrap items-center gap-2"><Pill tone="good">مربوط{data.name ? ` · ${data.name}` : ''}</Pill>
              <Button size="sm" disabled={busy} onClick={() => act('test')}>ابعت تجربة</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => act('unlink')}>فك الربط</Button></div>
          ) : <div><Button variant="primary" disabled={busy || !data.hookSet} onClick={() => act('link')}>اربط تليجرام</Button>{!data.hookSet && <p className="mt-1 text-xs text-muted">المدير لازم يفعّل البوت الأول.</p>}</div>}
          {admin && <div className="border-t border-line pt-3"><Button size="sm" disabled={busy} onClick={() => act('setup')}>{data.hookSet ? 'أعد تفعيل البوت' : 'فعّل البوت على الموقع'}</Button></div>}
        </div>
      )}
      {err && <Alert tone="crit" className="mt-2">{err}</Alert>}
    </Card>
  );
}

export function PushCard() {
  const [on, setOn] = useState<boolean | null>(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const toast = useToast();
  useEffect(() => { void pushOnThisDevice().then(setOn); }, []);
  const run = async (fn: () => Promise<void>, msg: string) => {
    setErr(''); setBusy(true);
    try { await fn(); toast(msg); setOn(await pushOnThisDevice()); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Card title={<span className="flex items-center gap-2"><Bell className="size-4" /> إشعارات الموبايل</span>}>
      <p className="text-sm">نفس التنبيهات تظهر كإشعار على الموبايل أو الكمبيوتر ده، حتى لو البرنامج مقفول.</p>
      {!pushSupported() ? <p className="mt-2 text-xs text-muted">المتصفح ده مش بيدعم الإشعارات. على الآيفون: افتح الموقع من Safari ← مشاركة ← «إضافة للشاشة الرئيسية»، وافتحه من هناك.</p> : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {on ? <><Pill tone="good">شغّالة على الجهاز ده</Pill>
            <Button size="sm" disabled={busy} onClick={() => run(async () => { await opsApi('POST', '/api/push', { action: 'test' }); }, 'اتبعت إشعار تجربة')}>ابعت تجربة</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(pushDisable, 'اتقفلت الإشعارات على الجهاز ده')}>اقفلها</Button></>
            : <Button variant="primary" disabled={busy || on === null} onClick={() => run(pushEnable, 'اتفعلت الإشعارات على الجهاز ده')}><Smartphone className="size-4" /> فعّل على الجهاز ده</Button>}
        </div>
      )}
      {err && <Alert tone="crit" className="mt-2">{err}</Alert>}
    </Card>
  );
}

export function ServerCard() {
  const mig = useServer<{ pending: string[]; commit: string }>('/api/admin/migrations');
  const ov = useServer<Overview>('/api/overview', 120000).data?.admin;
  const cronOk = ov ? Date.now() / 1000 - ov.cron < 900 : true;
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(''); const toast = useToast();
  const backup = async () => {
    setErr(''); setBusy('backup');
    try { await opsApi('POST', '/api/admin/backup', {}); toast('نسخة النهارده اتعملت على السيرفر (لو ماكانتش اتعملت)'); } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  };
  const migrate = async () => {
    setErr(''); setBusy('mig');
    try { const r = await opsApi<{ applied: string[] }>('POST', '/api/admin/migrations', {}); toast(r.applied.length ? `اتطبق: ${r.applied.join('، ')}` : 'مفيش حاجة تتطبق'); await mig.reload(); } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  };
  return (
    <Card title={<span className="flex items-center gap-2"><Database className="size-4" /> السيرفر</span>}>
      <div className="grid gap-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <DatabaseBackup className="size-4 text-muted" /> نسخة احتياطية كل يوم لوحدها على السيرفر (آخر 30 يوم).
          <Button size="sm" className="ms-auto" disabled={!!busy} onClick={backup}>اعمل نسخة النهارده دلوقتي</Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          تحديثات قاعدة البيانات: {mig.data ? (mig.data.pending.length ? <Pill tone="crit">{mig.data.pending.length} مستني</Pill> : <Pill tone="good">كله متطبق</Pill>) : '…'}
          {!!mig.data?.pending.length && <Button size="sm" variant="primary" className="ms-auto" disabled={!!busy} onClick={migrate}>طبّقها دلوقتي</Button>}
        </div>
        {ov && <>
          <div className="flex flex-wrap items-center gap-2">آخر نسخة يومية: {ov.backup.last ? <>{ov.backup.last.ok ? <Pill tone="good">اتعملت</Pill> : <Pill tone="crit">فشلت</Pill>}<span className="text-xs text-muted">{fmtDateTime(ov.backup.last.at)} · {ov.backup.daily} نسخة محفوظة</span></> : <Pill tone="warn">لسه</Pill>}</div>
          <div className="flex flex-wrap items-center gap-2">المهام التلقائية (cron): {cronOk ? <Pill tone="good">شغّالة</Pill> : <Pill tone="warn">مش متظبطة</Pill>}</div>
          <div className="flex flex-wrap items-center gap-2">بوت تليجرام: {ov.telegramReady ? <Pill tone="good">متظبط</Pill> : <Pill>مش متظبط</Pill>}</div>
        </>}
        <p className="text-xs text-muted">النسخة الشغالة: <span className="num" dir="ltr">{mig.data?.commit ? mig.data.commit.slice(0, 7) : '—'}</span></p>
      </div>
      {err && <Alert tone="crit" className="mt-2">{err}</Alert>}
    </Card>
  );
}

export function AiCard() {
  const { data, set } = useServer<{ keys: AiKey[]; base: string }>('/api/ai');
  const [url, setUrl] = useState(''); const [label, setLabel] = useState(''); const [err, setErr] = useState(''); const toast = useToast();
  const create = async () => {
    setErr('');
    try { const r = await opsApi<{ url: string; keys: AiKey[] }>('POST', '/api/ai', { action: 'create', label }); setUrl(r.url); setLabel(''); if (data) set({ ...data, keys: r.keys }); } catch (e) { setErr((e as Error).message); }
  };
  const revoke = async (id: number) => {
    const r = await opsApi<{ keys: AiKey[] }>('POST', '/api/ai', { action: 'revoke', id }); if (data) set({ ...data, keys: r.keys }); toast('الرابط اتقفل');
  };
  const copy = async () => { await navigator.clipboard.writeText(url).catch(() => {}); toast('اتنسخ الرابط'); };
  return (
    <Card title={<span className="flex items-center gap-2"><Bot className="size-4" /> الذكاء الاصطناعي (Claude / ChatGPT)</span>}>
      <p className="text-sm">رابط واحد تحطه في Claude أو ChatGPT كـ «Connector»، وبعدها تسأله عن أي صفحة في السيستم: التخطيط و«لو حصل كذا»، والمخزون، والأوردرات، والتصنيع، وأمازون ونون، والتحصيل، والتحليلات، وغيرها. قراءة بس، مش بيقدر يغيّر حاجة.</p>
      {url ? (
        <div className="mt-3 grid gap-2">
          <Alert tone="warn">انسخ الرابط دلوقتي، مش هيظهر تاني. أي حد معاه الرابط يقدر يقرا البيانات، فما تبعتهوش لحد.</Alert>
          <div className="flex gap-2"><input readOnly dir="ltr" className="flex-1 font-mono text-xs" value={url} onFocus={(e) => e.target.select()} /><Button onClick={copy}><Copy className="size-4" /> انسخ</Button></div>
          <ul className="grid gap-1 text-xs text-muted">
            <li><b>Claude:</b> Settings ← Connectors ← Add custom connector ← الصق الرابط.</li>
            <li><b>ChatGPT:</b> Settings ← Apps &amp; Connectors ← Advanced ← Developer mode ← Create ← الصق الرابط (Authentication: None).</li>
          </ul>
          <Button size="sm" variant="ghost" onClick={() => setUrl('')}>تمام</Button>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field label="اسم للرابط" className="min-w-40 flex-1"><input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="مثلًا: Claude بتاعي" /></Field>
          <Button variant="primary" onClick={create}>اعمل رابط</Button>
        </div>
      )}
      {!!data?.keys.length && (
        <ul className="mt-3 grid gap-1.5 border-t border-line pt-3 text-sm">{data.keys.map((k) => (
          <li key={k.id} className="flex flex-wrap items-center gap-2"><b>{k.label}</b><span className="text-xs text-muted">{k.by} · {fmtDateTime(k.createdAt)} · {k.lastAt ? `آخر استخدام ${fmtDateTime(k.lastAt)}` : 'لسه ما اتستخدمش'}</span>
            <Button size="sm" variant="danger" className="ms-auto" onClick={() => revoke(k.id)}><Trash2 className="size-3.5" /> اقفل</Button></li>))}
        </ul>
      )}
      {err && <Alert tone="crit" className="mt-2">{err}</Alert>}
    </Card>
  );
}
