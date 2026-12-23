import { redirect } from 'next/navigation';
import { groupHref, targetHref } from '@/lib/haproxy/target-links';

/**
 * Gruppen hatten bis 0.11 eine eigene Seite. Sie sind heute ein Filter der Seite „Ziele“, Lesezeichen
 * und Links aus älteren Mails führen dorthin. Nicht in `next.config.ts`: Umleitungen gelten dort vor
 * den Seiten, und `/reverse-proxy/:gruppe` träfe auch „Statistik“ und „Logs“.
 */
export default async function OldGroupPage({
  params,
  searchParams,
}: {
  params: Promise<{ scope: string }>;
  searchParams: Promise<{ dienst?: string | string[] }>;
}) {
  const [{ scope }, { dienst }] = await Promise.all([params, searchParams]);
  redirect(typeof dienst === 'string' && dienst ? targetHref(dienst) : groupHref(decodeURIComponent(scope)));
}
