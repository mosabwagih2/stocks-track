import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { photoUrls, usePreload } from './preloadPhotos';

const asked: string[] = []; const real = globalThis.Image;
class Fake { onload?: () => void; onerror?: () => void; set src(u: string) { asked.push(u); setTimeout(() => (u.includes('bad') ? this.onerror : this.onload)?.(), 1); } }
beforeEach(() => { asked.length = 0; vi.stubGlobal('Image', Fake); }); afterEach(() => { vi.stubGlobal('Image', real); });
const P = ({ now, later }: { now: string[]; later: string[] }) => { usePreload(now, later); return null; };

it("asks for this model's photos first, then the others, each once", async () => {
  const r = render(<P now={['/a1', '/a2']} later={['/a1', '/b1', '/b2', '/b3', '/b4']} />);
  await waitFor(() => expect(asked).toHaveLength(6)); expect(asked.slice(0, 2)).toEqual(['/a1', '/a2']); expect(new Set(asked).size).toBe(6);
  r.rerender(<P now={['/b1']} later={['/a1', '/b1']} />); await new Promise((ok) => setTimeout(ok, 20)); expect(asked).toHaveLength(6);
});
it('one that failed is asked for again', async () => {
  const r = render(<P now={['/bad']} later={[]} />); await waitFor(() => expect(asked).toEqual(['/bad'])); await new Promise((ok) => setTimeout(ok, 10));
  r.rerender(<P now={['/bad', '/c']} later={[]} />); await waitFor(() => expect(asked).toEqual(['/bad', '/bad', '/c']));
});
it('only photos kept as files are asked for', () => {
  expect(photoUrls({ image: 'data:image/jpeg;base64,x', photos: { 'احمر': 'srvfile:7', 'اسود': 'srvfile:9' } })).toEqual(['/api/files/7', '/api/files/9']); expect(photoUrls(undefined)).toEqual([]);
});
