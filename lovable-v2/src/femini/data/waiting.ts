import { can } from '@/femini/data/cpanel/ops';
import type { Derived } from '@/femini/hooks/data';
import { actor } from '@/femini/data/repo';
import { approvesReturns, canSwap, swapSide } from '@/femini/access';
import { waitingItems } from '@/femini/domain/waiting';

/** What waits for the signed-in user's approval, and what they sent. */
export const myWaiting = (d: Derived) => waitingItems(d.snap.drafts ?? [], d.snap.mkposts ?? [], { approvesReturns: approvesReturns(), swaps: canSwap(), side: swapSide(), name: actor(), sendsDeliveries: can('fdsend'), receives: can('receive') }, d.snap.deliveries ?? []);
