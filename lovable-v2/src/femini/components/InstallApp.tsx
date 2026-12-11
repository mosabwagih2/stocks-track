import { useEffect, useState } from 'react';
import { Download, MonitorSmartphone } from 'lucide-react';
import { Alert, Button, Card, Pill } from '@/femini/components/ui';
import { useToast } from '@/femini/components/toast';

/**
 * Server edition: the site installs as an app (its own icon and window) on Android, iPhone, Windows and Mac.
 * Chrome / Edge / Samsung offer a one-tap install (beforeinstallprompt, kept from page load); Safari has its own menu,
 * so the card shows the steps for the device it is opened on.
 */
interface InstallPrompt extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
let saved: InstallPrompt | null = null;
const listeners = new Set<() => void>();

/** Called once at start-up: keep the browser's install offer for the button, and register the service worker. */
export function initInstall() {
  if (typeof window === 'undefined') return;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); saved = e as InstallPrompt; listeners.forEach((f) => f()); });
  window.addEventListener('appinstalled', () => { saved = null; listeners.forEach((f) => f()); });
  if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
}

export const isInstalled = () => typeof window !== 'undefined'
  && (window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: window-controls-overlay)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true);

type Kind = 'ios' | 'ios-other' | 'mac-safari' | 'android' | 'desktop' | 'firefox';
function device(): Kind {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (ios) return /CriOS|FxiOS|EdgiOS/.test(ua) ? 'ios-other' : 'ios';
  if (/Firefox/.test(ua) && !/Android/.test(ua)) return 'firefox';
  if (/Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua)) return 'mac-safari';
  return /Android/.test(ua) ? 'android' : 'desktop';
}

const STEPS: Record<Kind, string[]> = {
  ios: ['افتح الموقع من Safari.', 'دوس زرار المشاركة (المربع اللي طالع منه سهم) تحت.', 'اختار «إضافة إلى الشاشة الرئيسية» ← «إضافة».', 'افتح البرنامج من الأيقونة وسجّل دخول مرة واحدة.'],
  'ios-other': ['على الآيفون التسطيب من Safari بس: انسخ الرابط وافتحه في Safari.', 'دوس المشاركة ← «إضافة إلى الشاشة الرئيسية».'],
  'mac-safari': ['من قائمة File (ملف) فوق اختار «Add to Dock» (إضافة إلى Dock).', 'البرنامج هيظهر في الـDock والـLaunchpad.'],
  android: ['لو الزرار مش ظاهر: افتح قائمة Chrome (⋮) فوق.', 'اختار «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».'],
  desktop: ['لو الزرار مش ظاهر: في Chrome أو Edge دوس أيقونة التسطيب في آخر شريط العنوان (شاشة عليها سهم).', 'أو من القائمة (⋮ أو …) ← «تثبيت Fémini Stock» / «التطبيقات ← تثبيت الموقع ده كتطبيق».'],
  firefox: ['Firefox على الكمبيوتر مش بيسطّب مواقع كبرامج. افتح الموقع من Chrome أو Edge وسطّبه من هناك.'],
};

export function InstallCard() {
  const [, bump] = useState(0);
  const [installed, setInstalled] = useState(isInstalled());
  const toast = useToast();
  useEffect(() => {
    const f = () => { bump((n) => n + 1); setInstalled(isInstalled()); };
    listeners.add(f); return () => { listeners.delete(f); };
  }, []);
  const kind = device();
  const install = async () => {
    if (!saved) return;
    await saved.prompt();
    const { outcome } = await saved.userChoice;
    saved = null; bump((n) => n + 1);
    if (outcome === 'accepted') toast('اتسطّب البرنامج');
  };
  return (
    <Card title={<span className="flex items-center gap-2"><MonitorSmartphone className="size-4" /> البرنامج على الموبايل والكمبيوتر</span>}>
      <p className="text-sm">سطّب الموقع كبرنامج: أيقونة على الشاشة، يفتح في شباك لوحده من غير شريط المتصفح، والإشعارات توصل عليه. شغّال على أندرويد وآيفون وويندوز وماك.</p>
      {installed ? <div className="mt-3"><Pill tone="good">إنت فاتح البرنامج المتسطّب</Pill></div> : (
        <div className="mt-3 grid gap-2">
          {saved && <div><Button variant="primary" onClick={install}><Download className="size-4" /> سطّب البرنامج على الجهاز ده</Button></div>}
          {!saved && <ol className="grid list-decimal gap-1 ps-5 text-sm">{STEPS[kind].map((s) => <li key={s}>{s}</li>)}</ol>}
          {kind === 'ios' && <Alert>بعد التسطيب فعّل «إشعارات الموبايل» من جوه البرنامج نفسه (الآيفون بيبعت الإشعارات للبرنامج المتسطّب بس).</Alert>}
        </div>
      )}
    </Card>
  );
}
