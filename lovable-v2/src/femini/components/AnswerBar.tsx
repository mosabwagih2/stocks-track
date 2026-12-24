import { useState, type ReactNode } from 'react';
import { Check, MessageSquarePlus, Undo2 } from 'lucide-react';
import type { ReturnReview } from '@/femini/domain/types';
import { Button, NoteBox } from '@/femini/components/ui';

/**
 * The foot of an approval card: approve, or send back. Sending back needs a reason, so it asks for it first; a note with an
 * approval is optional and stays folded until it is wanted.
 */
export function AnswerBar({ ok, okDisabled, backDisabled, back, busy, note, setNote, onAnswer, onNote, extra }: { ok: string; okDisabled?: boolean; backDisabled?: boolean; /** who it goes back to: «رجّعه للمخزن» */ back: string; busy: boolean; note: string; setNote: (v: string) => void; onAnswer: (ok: boolean) => void; /** writes the note alone, without an answer */ onNote?: () => void; extra?: ReactNode }) {
  const [mode, setMode] = useState<'' | 'note' | 'back'>('');
  if (mode === 'back') return (
    <div className="grid gap-3">
      <p className="text-sm font-semibold">إيه اللي محتاج يتعدّل؟</p>
      <NoteBox value={note} onChange={setNote} placeholder="اكتب السبب عشان صاحب الطلب يعرف يعدّل إيه" className="w-full" />
      <div className="flex gap-2">
        <Button variant="primary" className="h-11 flex-1" disabled={busy || backDisabled || !note.trim()} onClick={() => onAnswer(false)}><Undo2 className="size-4" /> {back}</Button>
        <Button className="h-11" disabled={busy} onClick={() => setMode('')}>إلغاء</Button>
      </div>
    </div>);
  return (
    <div className="grid gap-3">
      {mode === 'note' && <div className="flex items-start gap-2">
        <NoteBox value={note} onChange={setNote} placeholder="ملاحظة (اختياري)" className="w-full" />
        {onNote && <Button disabled={busy || !note.trim()} onClick={onNote}>ابعت الملاحظة بس</Button>}
      </div>}
      <div className="flex gap-2">
        <Button variant="primary" className="h-11 min-w-0 flex-1" disabled={busy || okDisabled} onClick={() => onAnswer(true)}><Check className="size-4" /> {ok}</Button>
        <Button className="h-11" disabled={busy || backDisabled} onClick={() => setMode('back')}><Undo2 className="size-4" /> رجّعه</Button>
      </div>
      {(mode === '' || extra) && <div className="-mb-1 flex flex-wrap items-center gap-1">
        {mode === '' && <Button size="sm" variant="ghost" onClick={() => setMode('note')}><MessageSquarePlus className="size-4" /> أضف ملاحظة</Button>}
        {extra}
      </div>}
    </div>);
}

/** What was written on a request so far, as short lines. */
export function RequestNotes({ notes }: { notes?: ReturnReview['notes'] }) {
  const said = (notes ?? []).filter((n) => n.text); if (!said.length) return null;
  return <ul className="grid gap-1.5">{said.map((n, i) => <li key={i} className="border-s-2 border-line2 ps-3 text-sm whitespace-pre-wrap"><span className="text-muted">{n.by}{n.kind === 'reject' ? ' (رجّعه)' : ''}: </span>{n.text}</li>)}</ul>;
}
