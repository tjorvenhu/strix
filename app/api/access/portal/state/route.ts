import { answerPortal } from '@/lib/portal/answer';
import { portalState } from '@/lib/portal/page';

/** Verlängern oder beenden: `/.strix/portal`. */
export const POST = (request: Request) => answerPortal(request, (_request, _service, host) => portalState(request, host));
