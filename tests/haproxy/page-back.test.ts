import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { ERROR_PAGE_STATUSES, renderErrorPage } from '@/ui/static/page';

/** Das Skript hinter dem Verweis ausführen: ist „Zurück“ danach zu sehen? */
function visible(status: number, referrer: string, href = 'https://app.example.org/x'): boolean {
  const html = renderErrorPage(status);
  expect(html).toContain('<a class="link" href="/" style="display:none"');
  const script = /<\/a><script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
  const link = { style: { display: 'none' } };
  runInNewContext(script, {
    document: { referrer, querySelector: () => link },
    location: { origin: new URL(href).origin, href },
  });
  return link.style.display === '';
}

describe('„Zurück“ auf den Fehlerseiten', () => {
  it('fehlt, wo es nirgendwohin zurückgeht', () => {
    for (const status of ERROR_PAGE_STATUSES) {
      expect(visible(status, ''), `${status}: Adresse eingetippt`).toBe(false);
      expect(visible(status, 'https://suche.example.com/'), `${status}: von einer fremden Seite`).toBe(false);
      expect(visible(status, 'https://app.example.org/x', 'https://app.example.org/x#a'), `${status}: neu geladen`).toBe(false);
    }
    expect(visible(403, 'https://app.example.org.evil.example/')).toBe(false);
  });

  it('steht da, wenn der Besucher von einer anderen Seite derselben Domain kam', () => {
    expect(visible(404, 'https://app.example.org/liste')).toBe(true);
  });
});
