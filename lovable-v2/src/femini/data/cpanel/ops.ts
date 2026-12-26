/**
 * Server edition only: the operations features that live on the server (php-app/app/src/Ops): notices, Telegram, phone
 * notifications, activity log, order tickets, attendance with fingerprint, the overview, AI links. The browser edition has none
 * of these, so every caller checks `serverEdition` first. The server checks every permission again.
 */
import { boot } from '@/femini/data';
import { shrinkImage } from '@/femini/data/photos';

export class ApiError extends Error {
  constructor(message: string, public status: number, public code: string, public data: Record<string, unknown>) { super(message); }
}

export async function opsApi<T = Record<string, unknown>>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, {
    method, credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': boot?.csrf ?? '' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.ok === false) throw new ApiError(String(data.message ?? 'السيرفر رفض الطلب.'), r.status, String(data.error ?? ''), data);
  return data as T;
}

/** Uploads a photo / PDF for a ticket; returns the file id kept on the server. */
export const uploadTicketFile = (file: File, draft: string) => uploadFile(file, 'ticket', 'ticket', draft);
/** the picture of an Amazon / noon order that came back: on the server before the return is sent, so a return never waits without it */
export const uploadReturnPhoto = async (file: File, order: string) => uploadFile(await shrinkImage(file, 2000), 'ret_photo', 'mkret', order.replace(/[^\w.-]/g, '-').slice(0, 64));
async function uploadFile(file: File | Blob, kind: string, ownerType: string, ownerId: string): Promise<number> {
  const fd = new FormData();
  fd.append('file', file, (file as File).name || 'photo.jpg'); fd.append('kind', kind); fd.append('owner_type', ownerType); fd.append('owner_id', ownerId);
  const r = await fetch('/api/files', { method: 'POST', credentials: 'same-origin', headers: { 'X-CSRF-Token': boot?.csrf ?? '' }, body: fd });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.ok === false) throw new ApiError(String(data.message ?? 'الملف ما اترفعش.'), r.status, String(data.error ?? ''), data);
  return Number(data.file.id);
}

export const me = () => boot?.user;
export const can = (perm: string) => boot?.user?.role === 'admin' || (boot?.user?.perms ?? []).includes('*') || (boot?.user?.perms ?? []).includes(perm);
export const isAdminUser = () => boot?.user?.role === 'admin' || (boot?.user?.perms ?? []).includes('*');
/** the admin or a manager (role «مدير»): the warehouse's management actions, as Permissions::isManager */
export const isManagerUser = () => isAdminUser() || boot?.user?.role === 'manager';

// ---------------------------------------------------------------- types (as the server sends them)

export interface Notice { id: number; kind: string; title: string; body: string; url: string; at: string; seen: boolean }
export interface NoticeList { list: Notice[]; unread: number }

export interface TicketEntry { t: string; by: string; kind: string; text?: string; files?: number[] }
export interface Ticket {
  id: number; no: string; type: string; status: 'open' | 'closed'; title: string; refs: string[]; follow: string; outcome: string | null;
  /** the part of the work it is about (Tickets::SECTIONS): a customer return, a factory delivery, a shop supply … */ section: string;
  openedBy: string; openedByName: string; owner: string; ownerName: string; createdAt: string; updatedAt: string; closedAt: string | null; timeline: TicketEntry[];
}
export interface TicketsData {
  list: Ticket[]; types: Record<string, string>; follow: Record<string, string>; outcomes: Record<string, string>; sections: Record<string, string>;
  /** what a new ticket may be about, and how one is closed: fewer than the names above, which older tickets still use */ newTypes: string[]; closeWith: string[];
  manager: boolean; canOpen: boolean; people: { id: string; name: string }[];
}

export interface Plan { start: string; end: string; off: number[]; grace: number }
/** The workplace: note = record the distance and tell the managers when far; block = also refuse a check in / out from far away */
export type PlaceMode = 'off' | 'note' | 'block';
export interface Place { lat: number | null; lng: number | null; radius: number; mode: PlaceMode }
export interface AttSettings { people: string[]; def: Plan; per: Record<string, Plan>; bio: { mode: 'off' | 'all' | 'some'; users: string[] }; place: Place }
export interface AtPlace { dist: number; far: boolean }
/** in / out are Cairo "HH:MM"; worked in minutes */
export interface AttDay { user: string; name: string; day: string; in: string | null; out: string | null; inBio: boolean; outBio: boolean; plan: string; late: number; early: number; note: string; fixed: boolean; worked: number | null; inAt?: AtPlace | null; outAt?: AtPlace | null }
export interface AttTotal { user: string; name: string; days: number; late: number; lateMin: number; early: number; absent: number; worked: number; bio: number; plan: Plan }
export interface AttMe { tracked: boolean; today: AttDay | null; plan: Plan; bio: boolean; hasDevice: boolean; open: boolean; place?: PlaceMode }
export interface AttendanceData {
  me: AttMe; manager: boolean; days: AttDay[]; absent: { user: string; name: string; day: string }[]; totals: AttTotal[]; today: string;
  settings?: AttSettings; devices?: BioDevice[];
  /** managers: every device each person opened the system from (activity log) */
  seen?: SeenDevice[];
}

export interface BioDevice { id: string; user: string; name?: string; device: string; at: string; used: string | null }
export interface SeenDevice { user: string; name: string; device: string; first: string; last: string; times: number; ips: number }
export interface ActivitySession { sid: string; user: string; name: string; device: string; ip: string; start: string; last: string; active: number; n: number; events?: [string, string][] }

export interface Overview {
  tickets: { open: number; mine: number; stale: number; oldestDays: number };
  attendance: AttMe; targets: Record<string, number>;
  telegram: { configured: boolean; linked: boolean; name: string; bot: string };
  team?: { in: number; late: number; tracked: number; out: number };
  admin?: { pending: string[]; commit: string; backup: { last: { at: string; ok: boolean; error?: string; name?: string } | null; daily: number; newest: string | null }; cron: number; telegramReady: boolean };
}

export interface AiKey { id: number; label: string; by: string; createdAt: string; lastAt: string | null }

// ---------------------------------------------------------------- fingerprint (WebAuthn) in the browser

const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const toB64u = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const bioSupported = () => typeof window !== 'undefined' && !!window.PublicKeyCredential && !!navigator.credentials;

/** Registers this phone's fingerprint / Face ID for the signed-in account. */
export async function bioRegister(): Promise<void> {
  const { options: o } = await opsApi<{ options: { challenge: string; rp: { id: string; name: string }; user: { id: string; name: string; displayName: string }; pubKeyCredParams: PublicKeyCredentialParameters[]; authenticatorSelection: AuthenticatorSelectionCriteria; attestation: AttestationConveyancePreference; timeout: number; excludeCredentials?: { type: 'public-key'; id: string }[] } }>('POST', '/api/attendance', { action: 'bioOptions', purpose: 'register' });
  let cred: PublicKeyCredential | null;
  try {
    cred = await navigator.credentials.create({ publicKey: { ...o, challenge: fromB64u(o.challenge), user: { ...o.user, id: fromB64u(o.user.id) }, excludeCredentials: (o.excludeCredentials ?? []).map((c) => ({ type: c.type, id: fromB64u(c.id) })) } }) as PublicKeyCredential | null;
  } catch (e) {
    if ((e as DOMException)?.name === 'InvalidStateError') throw new Error('الموبايل ده متسجّل بالفعل لحسابك.');
    throw e;
  }
  if (!cred) throw new Error('اتلغى التسجيل.');
  const r = cred.response as AuthenticatorAttestationResponse;
  const device = await deviceName();
  await opsApi('POST', '/api/attendance', { action: 'bioRegister', cred: { id: cred.id, clientDataJSON: toB64u(r.clientDataJSON), attestationObject: toB64u(r.attestationObject), device } });
}

/** a readable name for this phone: the model where the browser tells it (Android Chrome), else the system */
async function deviceName(): Promise<string> {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : 'جهاز';
  let model = '';
  try {
    const uad = (navigator as Navigator & { userAgentData?: { getHighEntropyValues(h: string[]): Promise<{ model?: string }> } }).userAgentData;
    model = (await uad?.getHighEntropyValues(['model']))?.model ?? '';
  } catch { /* not offered */ }
  return `${os}${model ? ` ${model}` : ''} · اتسجّل ${new Date().toLocaleDateString('en-GB')}`;
}

/** Asks the phone for the fingerprint / Face ID and returns the signed answer for a check in / out. */
export async function bioAssert(): Promise<Record<string, string>> {
  const { options: o } = await opsApi<{ options: { challenge: string; rpId: string; allowCredentials: { type: 'public-key'; id: string }[]; userVerification: UserVerificationRequirement; timeout: number } }>('POST', '/api/attendance', { action: 'bioOptions', purpose: 'punch' });
  const cred = await navigator.credentials.get({ publicKey: { ...o, challenge: fromB64u(o.challenge), allowCredentials: o.allowCredentials.map((c) => ({ type: c.type, id: fromB64u(c.id) })) } }) as PublicKeyCredential | null;
  if (!cred) throw new Error('اتلغت البصمة.');
  const r = cred.response as AuthenticatorAssertionResponse;
  return { id: cred.id, clientDataJSON: toB64u(r.clientDataJSON), authenticatorData: toB64u(r.authenticatorData), signature: toB64u(r.signature) };
}

// ---------------------------------------------------------------- the phone's location (only for the workplace check)

export interface Loc { lat: number; lng: number; acc: number }

/** The phone's location now, or an error the person can act on (location off, permission refused). */
export function getLocation(timeout = 15000): Promise<Loc> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { reject(new Error('الموبايل ده مش بيدي الموقع للمتصفح.')); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy) }),
      (e) => reject(new Error(e.code === 1 ? 'اسمح للبرنامج يشوف الموقع (من إعدادات المتصفح للموقع ده) وشغّل الـGPS.' : 'مقدرناش نعرف مكانك دلوقتي. شغّل الـGPS وجرّب تاني.')),
      { enableHighAccuracy: true, timeout, maximumAge: 60000 },
    );
  });
}

// ---------------------------------------------------------------- phone notifications (Web Push) in the browser

export const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export async function pushEnable(): Promise<void> {
  if (!pushSupported()) throw new Error('المتصفح ده ما بيدعمش الإشعارات. على الآيفون: أضف البرنامج للشاشة الرئيسية الأول.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('الإشعارات مقفولة للموقع ده من إعدادات المتصفح.');
  const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  await navigator.serviceWorker.ready;
  const { publicKey } = await opsApi<{ publicKey: string }>('GET', '/api/push');
  const sub = (await reg.pushManager.getSubscription()) ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(publicKey) });
  await opsApi('POST', '/api/push', { action: 'subscribe', sub: sub.toJSON() });
}

export async function pushDisable(): Promise<void> {
  const reg = pushSupported() ? await navigator.serviceWorker.getRegistration('/') : undefined;
  const sub = await reg?.pushManager.getSubscription();
  if (sub) { await opsApi('POST', '/api/push', { action: 'unsubscribe', endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
}

export async function pushOnThisDevice(): Promise<boolean> {
  if (!pushSupported()) return false;
  const reg = await navigator.serviceWorker.getRegistration('/');
  return !!(await reg?.pushManager.getSubscription()) && Notification.permission === 'granted';
}

export const fmtTime = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' }) : '—';
export const fmtDateTime = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' }) : '—';
/** «2 س 32 د», kept right to left (an isolate) even inside a left-to-right number box, so the hours always come first */
export const fmtDur = (sec: number) => { const m = Math.round(sec / 60); return `\u2067${m < 60 ? `${m} د` : `${Math.floor(m / 60)} س ${m % 60} د`}\u2069`; };
