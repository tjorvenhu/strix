import { NextResponse } from 'next/server';
import { requireSession } from '@/lib/session';
import { ApiError, handleError } from '@/lib/api';
import { answerFor } from '@/lib/answers';
import { msg } from '@/lib/i18n';

const WAIT_MS = 15_000;

/** Die Antwort auf eine Handlung abholen, deren Verbindung abgerissen ist (`lib/answers.ts`). 202: sie läuft noch. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession(request);
    const answer = await answerFor(session.userId, (await params).id, WAIT_MS);
    if (answer === null) throw new ApiError(msg('Zu dieser Anfrage gibt es keine Antwort.'), 404);
    return answer === 'running' ? NextResponse.json({ success: true }, { status: 202 }) : answer;
  } catch (err) {
    return handleError(err);
  }
}
