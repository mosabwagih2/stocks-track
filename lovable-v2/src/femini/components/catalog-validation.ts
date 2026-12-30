/** "pa-3", "pa 3", "Pa_3" and "PA3" are the same model: keep letters and digits only, upper-case. */
export const normalizeModelCode = (raw: string) => raw.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** A code typed by hand, once normalised: one letter or one number is enough (A, 1, PAN6). Never a zero first: 01 and 1 would read as the same model. */
export const HAND_CODE = /^[A-Z1-9][A-Z0-9]{0,9}$/;
/** A code kept exactly as the pickup writes it (FC-PAN6-Bundle): a letter or 1-9 first, then letters, digits, hyphen or underscore. */
export const EXACT_CODE = /^[A-Za-z1-9][A-Za-z0-9_-]{0,23}$/;
/** the code as it will be saved: typed by hand it is normalised, from a pickup it stays exactly as written */
export const modelCodeOf = (raw: string, exact: boolean) => (exact ? raw.trim() : normalizeModelCode(raw));

/** Why a model cannot take the code `to` ('' = it can). `others`: every other model's codes, now and before a rename; `first`: its own first code, always free to go back to. */
export function renameError(to: string, others: string[], first?: string): string {
  if (to !== first && !EXACT_CODE.test(to)) return 'الكود حروف إنجليزية أو أرقام أو - أو _، من خانة واحدة لحد 24، ومش بيبدأ بصفر.';
  return others.some((c) => c.toUpperCase() === to.toUpperCase()) ? 'الكود ده بتاع موديل تاني (موجود أو مؤرشف أو كان اسمه كده قبل كده).' : '';
}

export function validateNewModel(input: { code: string; name: string; min: string; colors: string[]; sizes: string[] }, exists: boolean, exact = false) {
  const errors: Record<string, string> = {};
  if (exact ? !EXACT_CODE.test(input.code.trim()) : !HAND_CODE.test(normalizeModelCode(input.code))) errors.code = exact ? 'الكود زي البيك أب: يبدأ بحرف إنجليزي أو رقم (مش صفر) وبعده حروف أو أرقام أو - أو _ ولحد 24 حرف.' : 'أدخل كودًا من حروف إنجليزية أو أرقام، من خانة واحدة لحد 10، ومش بيبدأ بصفر (مثل 1 أو A أو PAN6).';
  else if (exists) errors.code = 'كود الموديل موجود أو مؤرشف؛ اختر كودًا آخر أو استعد الموديل المؤرشف.';
  if (!input.name.trim()) errors.name = 'أدخل اسم الموديل.';
  if (!input.colors.length) errors.colors = 'اختر لونًا واحدًا على الأقل.';
  if (!input.sizes.length) errors.sizes = 'اختر مقاسًا واحدًا على الأقل.';
  if (input.min.trim() && (!Number.isInteger(Number(input.min)) || Number(input.min) < 0)) errors.min = 'حد التنبيه يجب أن يكون عددًا صحيحًا غير سالب.';
  return errors;
}

/** What Vendoor calls each colour, as typed («اخضر، فستقي» beside our colour), read as { their name: ours }; `error` says why it cannot be saved. */
export function theirColorsOf(typed: Record<string, string>, own: string[]): { map: Record<string, string>; error: string } {
  const map: Record<string, string> = {}; let error = '';
  for (const c of own) for (const v of (typed[c] ?? '').split(/[,،\n]/).map((x) => x.trim()).filter(Boolean)) {
    if (v === c) continue;   // the same name on both sides needs nothing
    if (own.includes(v)) error ||= `«${v}» لون موجود في الموديل نفسه، فمينفعش يبقى اسم للون تاني.`;
    else if (Object.hasOwn(map, v) && map[v] !== c) error ||= `«${v}» مكتوب قدام لونين.`;
    else map[v] = c;
  }
  return { map, error };
}
