import { describe, it, expect } from 'vitest';
import {
  certCovers,
  certificateCovers,
  findCertificateFor,
  pemFileName,
  servedCertificate,
  certificateUse,
  certificateUsers,
  certificateKeepers,
  type AcmeCertificate,
} from '@/lib/haproxy/certs';
import { servedFiles } from '@/lib/haproxy/cert-upload';

const cert = (domains: string[], createdAt: string | null = '2026-05-01T09:12:00Z'): AcmeCertificate => ({
  mainDomain: domains[0], domains, keyLength: 'ec-384', createdAt, renewAt: null,
});
const CERTS = [cert(['cloud.example.org']), cert(['example.net', 'www.example.net']), cert(['*.kunde.example', 'kunde.example'])];

describe('certCovers', () => {
  it('deckt bei einer Wildcard GENAU eine Ebene ab', () => {
    // Das ist der Unterschied zur ACL, die mit `-m end` jede Tiefe trifft. Wer
    // beide Regeln zusammenlegt, beantragt entweder zu viel oder zu wenig.
    expect(certCovers('*.kunde.example', 'app.kunde.example')).toBe(true);
    expect(certCovers('*.kunde.example', 'a.b.kunde.example')).toBe(false);
    expect(certCovers('*.kunde.example', 'kunde.example')).toBe(false);
  });

  it('lässt sich nicht von einer ähnlich endenden Domain täuschen', () => {
    expect(certCovers('*.kunde.example', 'fremdekunde.example')).toBe(false);
  });

  it('vergleicht ohne Wildcard exakt und ohne Groß-/Kleinschreibung', () => {
    expect(certCovers('kunde.example', 'KUNDE.example')).toBe(true);
    expect(certCovers('kunde.example', 'app.kunde.example')).toBe(false);
  });

  it('deckt eine Wildcard sich selbst ab', () => {
    // Sonst hielte `certificateUsers` einen Dienst auf `*.kunde.example` nicht für
    // einen Nutzer seines eigenen Zertifikats.
    expect(certCovers('*.kunde.example', '*.kunde.example')).toBe(true);
  });
});

describe('findCertificateFor', () => {
  const certs = CERTS;

  it('hält einen gescheiterten Antrag nicht für ein vorhandenes Zertifikat', () => {
    // Sonst entsteht der Dienst beim zweiten Versuch ohne PEM.
    expect(findCertificateFor([cert(['demo.example.org'], null)], ['demo.example.org'])).toBeNull();
  });

  it('findet das Wildcard-Zertifikat für eine neue Subdomain', () => {
    // Der Fall, für den es die Suche gibt: der zweite Dienst unter derselben
    // Wildcard bekommt keinen zweiten Antrag bei Let's Encrypt.
    expect(findCertificateFor(certs, ['api.kunde.example'])?.mainDomain).toBe('*.kunde.example');
  });

  it('deckt Apex und Subdomain zusammen ab, weil beide im Zertifikat stehen', () => {
    expect(findCertificateFor(certs, ['kunde.example', 'app.kunde.example'])?.mainDomain).toBe('*.kunde.example');
  });

  it('gibt null, sobald EINE Domain nicht abgedeckt ist', () => {
    expect(findCertificateFor(certs, ['app.kunde.example', 'neu.example'])).toBeNull();
    // Zwei Ebenen tief: das Zertifikat deckt das nicht ab, es muss ein eigenes her.
    expect(findCertificateFor(certs, ['a.b.kunde.example'])).toBeNull();
  });

  it('sagt bei einem Zertifikat ohne SANs nur Ja zu genau seiner Domain', () => {
    expect(certificateCovers(certs[0], ['cloud.example.org'])).toBe(true);
    expect(certificateCovers(certs[0], ['www.example.org'])).toBe(false);
  });
});

describe('pemFileName', () => {
  it('lässt eine gewöhnliche Domain unangetastet — so liegen die Dateien schon da', () => {
    expect(pemFileName('kunde.example')).toBe('kunde.example.pem');
  });

  it('macht aus dem Stern einen Unterstrich', () => {
    // Ein `*` im Dateinamen wäre in jedem Shell-Muster ein Zeichen zu viel.
    expect(pemFileName('*.kunde.example')).toBe('_.kunde.example.pem');
  });
});

/* ── Was HAProxy ausliefert, nicht was abdecken könnte ──
 *
 * Das Fehlerbild, aus dem das stammt: auf der Zertifikatsseite stand die
 * Wildcard `example.org, *.example.org` bei „Benutzt von" mit allen drei
 * Zielen, obwohl jedes sein eigenes Zertifikat hatte (und die Wildcard nie
 * ausgestellt war). Gezählt wurde jedes Zertifikat, das eine Domain abdeckt. */

describe('servedCertificate', () => {
  const wildcard = { file: 'example.org.pem', domains: ['example.org', '*.example.org'] };
  const own = { file: 'truenas.example.org.pem', domains: ['truenas.example.org'] };

  it('nimmt das Zertifikat mit genau diesem Namen vor der Wildcard', () => {
    expect(servedCertificate([wildcard, own], 'truenas.example.org')).toBe(own);
    expect(servedCertificate([own, wildcard], 'truenas.example.org')).toBe(own);
  });

  it('nimmt die Wildcard für einen Namen ohne eigenes Zertifikat', () => {
    expect(servedCertificate([wildcard, own], 'unifi.example.org')).toBe(wildcard);
    expect(servedCertificate([wildcard, own], 'example.org')).toBe(wildcard);
  });

  it('kennt die eine Ebene der Wildcard', () => {
    expect(servedCertificate([wildcard], 'a.b.example.org')).toBeNull();
    expect(servedCertificate([wildcard], 'fremd.example')).toBeNull();
  });

  it('bei gleichen Namen das erste der Liste, so lädt HAProxy das Verzeichnis', () => {
    const second = { file: 'z.pem', domains: ['truenas.example.org'] };
    expect(servedCertificate([own, second], 'truenas.example.org')).toBe(own);
  });

  it('bedient einen Dienst auf einer Wildcard mit dem Zertifikat dieses Musters', () => {
    expect(servedCertificate([own, wildcard], '*.example.org')).toBe(wildcard);
    expect(servedCertificate([own], '*.example.org')).toBeNull();
  });
});

describe('certificateUse', () => {
  const strix = { id: 'strix', domains: ['strix.example.org'] };
  const truenas = { id: 'truenas_example_org', domains: ['truenas.example.org'] };
  const unifi = { id: 'unifi_example_org', domains: ['unifi.example.org'] };
  const services = [strix, truenas, unifi];

  const wildcard = { file: 'example.org.pem', domains: ['example.org', '*.example.org'] };
  const ownStrix = { file: 'strix.example.org.pem', domains: ['strix.example.org'] };
  const ownTruenas = { file: 'truenas.example.org.pem', domains: ['truenas.example.org'] };
  const ownUnifi = { file: 'unifi.example.org.pem', domains: ['unifi.example.org'] };

  it('schreibt einen Dienst mit eigenem Zertifikat nicht zusätzlich unter die Wildcard', () => {
    const use = certificateUse([ownStrix, wildcard, ownTruenas, ownUnifi], services);
    expect(use.get(wildcard)).toEqual([]);
    expect(use.get(ownStrix)).toEqual([strix]);
    expect(use.get(ownTruenas)).toEqual([truenas]);
    expect(use.get(ownUnifi)).toEqual([unifi]);
  });

  it('ohne eigene Zertifikate benutzen alle die Wildcard', () => {
    const use = certificateUse([wildcard], services);
    expect(use.get(wildcard)).toEqual(services);
  });

  it('ein Dienst auf der Wildcard benutzt auch ein genaues Zertifikat darunter, das bei ihm landet', () => {
    const catchAll = { id: 'alle', domains: ['*.example.org'] };
    const use = certificateUse([wildcard, ownTruenas], [catchAll]);
    expect(use.get(wildcard)).toEqual([catchAll]);
    expect(use.get(ownTruenas)).toEqual([catchAll]);
  });

  it('das genaue Zertifikat gehört dem Eintrag, bei dem die Anfrage landet', () => {
    const catchAll = { id: 'alle', domains: ['*.example.org'] };
    // Exakte Einträge stehen vor den Wildcards (`insertServiceBlock`).
    const use = certificateUse([wildcard, ownTruenas], [truenas, catchAll]);
    expect(use.get(ownTruenas)).toEqual([truenas]);
    expect(use.get(wildcard)).toEqual([catchAll]);
  });

  it('nennt einen Dienst mit mehreren Domains auf demselben Zertifikat nur einmal', () => {
    const both = { id: 'beide', domains: ['example.org', 'www.example.org'] };
    expect(certificateUse([wildcard], [both]).get(wildcard)).toEqual([both]);
  });
});

/* ── Wann ein Zertifikat von acme.sh gelöscht werden darf ──
 *
 * Die Zertifikatsseite bietet das Löschen nur an, wenn `certificateKeepers`
 * leer ist, und `removeAcmeCertificate` fragt im Lock dieselbe Funktion. Die
 * Regel: kein Ziel bekommt es ausgeliefert, und es deckt keine Domain eines
 * Ziels ab (`certificateUsers`, wie beim Löschen eines Dienstes). Im Zweifel
 * bleibt es stehen. */

function acmeCert(mainDomain: string, domains: string[], createdAt: string | null = '2026-05-01T00:00:00Z'): AcmeCertificate {
  return { mainDomain, domains, keyLength: 'ec-256', createdAt, renewAt: null };
}

describe('certificateUsers', () => {
  it('zählt jeden Dienst, dessen Domain das Zertifikat abdeckt', () => {
    const app = { id: 'app', domains: ['app.kunde.example'] };
    const other = { id: 'fremd', domains: ['fremd.example'] };
    const wildcard = acmeCert('kunde.example', ['kunde.example', '*.kunde.example']);
    expect(certificateUsers(wildcard, [app, other])).toEqual([app]);
  });

  it('eine Wildcard deckt nur eine Ebene ab', () => {
    const deep = { id: 'tief', domains: ['a.b.kunde.example'] };
    expect(certificateUsers(acmeCert('*.kunde.example', ['*.kunde.example']), [deep])).toEqual([]);
  });
});

describe('certificateKeepers', () => {
  const app = { id: 'app', domains: ['app.kunde.example'] };
  const other = { id: 'fremd', domains: ['fremd.example'] };

  const keepers = (cert: AcmeCertificate, all: AcmeCertificate[], services: { id: string; domains: string[] }[], deployed: string[] | null = null) =>
    certificateKeepers(cert, servedFiles(all, [], deployed), services).map((service) => service.id);

  it('ein Zertifikat, das kein Ziel betrifft, hält niemand', () => {
    const left = acmeCert('alt.example', ['alt.example']);
    expect(keepers(left, [left], [app, other])).toEqual([]);
  });

  it('das eigene Zertifikat eines Ziels hält das Ziel', () => {
    const own = acmeCert('app.kunde.example', ['app.kunde.example']);
    expect(keepers(own, [own], [app, other])).toEqual(['app']);
  });

  it('eine Wildcard bleibt, solange ein Ziel darunter liegt, auch wenn HAProxy ihm sein eigenes ausliefert', () => {
    const own = acmeCert('app.kunde.example', ['app.kunde.example']);
    const wildcard = acmeCert('kunde.example', ['kunde.example', '*.kunde.example']);
    // Ausgeliefert wird das eigene, „Benutzt von" der Wildcard ist leer …
    const files = servedFiles([own, wildcard], [], null);
    expect(certificateUse(files, [app]).get(files.find((f) => f.file === 'kunde.example.pem')!)).toEqual([]);
    // … und trotzdem bleibt sie: sie deckt app ab.
    expect(keepers(wildcard, [own, wildcard], [app])).toEqual(['app']);
  });

  it('ein genaues Zertifikat, das HAProxy einem Dienst auf der Wildcard ausliefert, bleibt', () => {
    const catchAll = { id: 'alle', domains: ['*.kunde.example'] };
    const own = acmeCert('app.kunde.example', ['app.kunde.example']);
    // `app.kunde.example` deckt `*.kunde.example` nicht ab, ausgeliefert wird es trotzdem.
    expect(certificateUsers(own, [catchAll])).toEqual([]);
    expect(keepers(own, [own], [catchAll])).toEqual(['alle']);
  });

  it('ein nicht ausgerolltes Zertifikat bleibt, solange es ein Ziel abdeckt', () => {
    const own = acmeCert('app.kunde.example', ['app.kunde.example']);
    expect(keepers(own, [own], [app], [])).toEqual(['app']);
    expect(keepers(own, [own], [other], [])).toEqual([]);
  });

  it('einen nie ausgestellten Antrag hält niemand: er deckt nichts ab', () => {
    const failed = acmeCert('kunde.example', ['kunde.example', '*.kunde.example'], null);
    expect(keepers(failed, [failed], [app])).toEqual([]);
  });

  it('nennt jeden Dienst einmal, in der Reihenfolge der Datei', () => {
    const both = { id: 'beide', domains: ['kunde.example', 'www.kunde.example'] };
    const wildcard = acmeCert('kunde.example', ['kunde.example', '*.kunde.example']);
    expect(keepers(wildcard, [wildcard], [both, app, other])).toEqual(['beide', 'app']);
  });
});
