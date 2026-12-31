/** Der Rahmen der Seiten, die Strix unter der Domain einer Website oder des Captive Portals zeigt. */

import { both, renderStaticPage, staticNote } from '@/ui/static/page';
import { activeBrand } from '../haproxy/page-brand';
import { builtInDesign } from '../haproxy/page-design';
import { loadPageDesign } from '../haproxy/page-design-store';
import { pageTheme } from '../haproxy/page-theme';

const PAGE_HEADERS = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } as const;

export interface AccessPage {
  title: string;
  subtitle: string;
  note?: { text: string; tone: 'error' | 'warning' | 'info' };
  body: string;
}

export async function renderAccessPage(page: AccessPage, status: number): Promise<Response> {
  const stored = await loadPageDesign();
  const html = renderStaticPage(
    {
      locale: builtInDesign(stored).locale,
      title: both(page.title),
      subtitle: both(page.subtitle),
      body: (page.note ? staticNote(both(page.note.text), page.note.tone) : '') + page.body,
    },
    pageTheme(stored, activeBrand())
  );
  return new Response(html, { status, headers: PAGE_HEADERS });
}
