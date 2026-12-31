import { answerPortal } from '@/lib/portal/answer';
import { showPortal } from '@/lib/portal/page';

/** Die Seite des Captive Portals: `/` unter ihrer Domain. */
export const GET = (request: Request) => answerPortal(request, showPortal);
