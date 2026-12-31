import { answerPortal } from '@/lib/portal/answer';
import { portalAddressSeen } from '@/lib/portal/page';

/** Die zweite Adresse: `/.strix/adresse` unter dem Namen für IPv4 oder IPv6. */
export const POST = (request: Request) => answerPortal(request, portalAddressSeen);
