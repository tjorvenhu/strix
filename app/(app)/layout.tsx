import { headers } from 'next/headers';
import AppShell from '@/components/AppShell';
import DocumentTitle from '@/components/DocumentTitle';
import { readSessionView } from '@/lib/session-view';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Vor dem `catch`: beim Bauen gibt es keine Anfrage, und Next muss das hier merken dürfen.
  await headers();
  // Mit der ersten Antwort statt danach: sonst wartet jede Seite eine Runde, bevor sie ihre Daten holt.
  const session = await readSessionView().catch(() => undefined);
  return (
    <>
      {/* Neben der Hülle und nicht in ihr: der Titel soll auch stimmen, solange die
          Hülle noch nicht steht, und dann zeigt sie ihre Kinder nicht. */}
      <DocumentTitle />
      <AppShell initialSession={session}>{children}</AppShell>
    </>
  );
}
