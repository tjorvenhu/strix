/**
 * Was an Zertifikaten auf der Maschine liegt — gelesen, nicht gespeichert.
 *
 * ── Warum es diese Datei gibt ──
 *
 * Die einfache Annahme wäre: ein Zertifikat gehört genau einem Dienst, es
 * entsteht mit ihm (`issueAndDeploy` beim Anlegen) und vergeht mit ihm
 * (`dropCertificate` beim Löschen). Das trägt, solange jede Domain genau einem
 * Eintrag gehört — dafür sorgt die Konfliktprüfung.
 *
 * Mit Wildcards trägt es nicht, und zwar genau da, wo Wildcards ihren Sinn
 * haben: `app.kunde.example` und `api.kunde.example` sind zwei Dienste auf EINEM
 * Zertifikat `*.kunde.example`. Den ersten zu löschen nähme dem zweiten das PEM weg.
 * Das fällt nicht heute auf, sondern beim nächsten Start von HAProxy — dieselbe
 * Sorte Fehler, wegen der das PEM beim Löschen vor der Prüfung beiseitegelegt
 * wird und nicht danach.
 *
 * Die Wahrheit über die Zertifikate liegt deshalb bei ihren Dateien (`lib/acme/store.ts`) und
 * nicht in der Datenbank, aus demselben Grund wie bei den Diensten.
 *
 * Rein und ohne Zugriff auf die Maschine (`tests/haproxy/certs.test.ts`).
 */

import { domainCovers, isWildcardDomain } from './config';

/** Ein Zertifikat, das Strix ausgestellt hat und erneuert. */
export interface AcmeCertificate {
  /** Die erste Domain. Nach ihr heißt der Erneuerungseintrag und die PEM-Datei. */
  mainDomain: string;
  /** Hauptdomain und SANs zusammen — alles, was das Zertifikat abdeckt. */
  domains: string[];
  /** `ec-256`, `4096`, … `null` heißt: stand nicht in der Zeile. */
  keyLength: string | null;
  /** Wann das Zertifikat ausgestellt wurde. `null` heißt: nie. Von vor 0.9 kann ein
   *  gescheiterter Antrag in der Liste stehen, ohne Zertifikat. Er deckt nichts ab. */
  createdAt: string | null;
  /** Ab wann es erneuert wird. */
  renewAt: string | null;
}

/**
 * Ob ein Zertifikatseintrag den Hostnamen abdeckt.
 *
 * Das ist NICHT dieselbe Regel wie bei der ACL. `*.kunde.example` deckt im
 * Zertifikat genau eine Ebene ab: `a.kunde.example` ja, `a.b.kunde.example` nein, und die
 * nackte `kunde.example` auch nicht. Die ACL vergleicht dagegen mit `-m end` und
 * trifft jede Tiefe.
 *
 * Der Unterschied ist der Grund, warum das hier eine eigene Funktion ist und
 * nicht `domainCovers` aus `config.ts`. Wer beide zusammenlegt, bekommt genau
 * einen von zwei Fehlern: entweder wird für einen Host, den das Zertifikat gar
 * nicht abdeckt, keins beantragt (Zertifikatswarnung im Browser), oder es wird
 * bei jedem Anlegen eins beantragt, das schon da ist (Kontingent bei Let's
 * Encrypt).
 */
export function certCovers(pattern: string, host: string): boolean {
  const p = pattern.toLowerCase();
  const h = host.toLowerCase();
  if (!p.startsWith('*.')) return p === h;

  const suffix = p.slice(1);
  if (!h.endsWith(suffix)) return false;
  // Genau eine Ebene: was vor dem Suffix steht, darf keinen Punkt mehr haben
  // und muss überhaupt da sein.
  const label = h.slice(0, h.length - suffix.length);
  return label.length > 0 && !label.includes('.');
}

/** Ob dieses Zertifikat ALLE geforderten Domains abdeckt. */
export function certificateCovers(cert: AcmeCertificate, domains: string[]): boolean {
  return domains.every((domain) => cert.domains.some((p) => certCovers(p, domain)));
}

/**
 * Das Zertifikat, das für diese Domains schon da ist — oder `null`.
 *
 * Gesucht wird das erste, das alles abdeckt. Es gibt keine Rangfolge unter
 * mehreren Treffern: dass zwei Zertifikate dieselbe Domainmenge abdecken, ist
 * schon der Zustand, den `dropCertificate` beim Wechsel der Hauptdomain
 * vermeidet — zwei Erneuerungseinträge für überlappende Domains nehmen sich
 * gegenseitig die Challenge weg.
 */
export function findCertificateFor(
  certs: AcmeCertificate[],
  domains: string[]
): AcmeCertificate | null {
  // Nur was ausgestellt ist. Ein gescheiterter Antrag kann in der Liste
  // stehen: als „schon vorhanden" gelesen, entstünde der Dienst beim
  // zweiten Versuch ohne Zertifikat, und HAProxy antwortete mit dem Platzhalter.
  return certs.find((cert) => cert.createdAt !== null && certificateCovers(cert, domains)) ?? null;
}

/**
 * Welches der geladenen Zertifikate HAProxy für diesen Namen ausliefert.
 *
 * HAProxy lädt `/etc/haproxy/certs` als Ganzes und wählt per SNI: zuerst ein
 * Zertifikat, das genau diesen Namen trägt, erst danach eins, dessen Wildcard
 * ihn abdeckt. Liegen für `app.kunde.example` ein eigenes Zertifikat und
 * `*.kunde.example` daneben, bekommt der Browser das eigene, und die Wildcard
 * bedient den Namen nicht. „Deckt ab" (`certCovers`) ist deshalb nicht
 * „wird benutzt": die Zertifikatsseite zählte sonst beide als benutzt.
 *
 * Bei Gleichstand das erste der Liste. HAProxy liest das Verzeichnis in der
 * Reihenfolge der Dateinamen, so reicht der Aufrufer die Liste herein.
 *
 * Ein Name, der selbst eine Wildcard ist (`*.kunde.example` als Domain eines
 * Dienstes), steht für die Namen darunter, für die es kein eigenes Zertifikat
 * gibt: bedient wird er von dem Zertifikat, das genau dieses Muster trägt.
 */
export function servedCertificate<T extends { domains: string[] }>(certs: readonly T[], host: string): T | null {
  const h = host.toLowerCase();
  return (
    certs.find((cert) => cert.domains.some((name) => name.toLowerCase() === h)) ??
    certs.find((cert) => cert.domains.some((name) => isWildcardDomain(name) && certCovers(name, h))) ??
    null
  );
}

/**
 * Welche Dienste welches Zertifikat benutzen: das, was HAProxy für ihre Namen
 * ausliefert (`servedCertificate`), nicht jedes, das sie abdecken könnte.
 *
 * Ein Dienst auf einer Wildcard (`*.kunde.example`) benutzt außerdem jedes
 * Zertifikat mit einem genauen Namen darunter, wenn HAProxy es für diesen Namen
 * ausliefert und die Anfrage bei diesem Dienst landet. Landen heißt: der erste
 * Dienst in der Reihenfolge der Datei, dessen ACL den Namen trifft
 * (`domainCovers`), wie bei `shadowedBy`. Hat der Name einen eigenen Eintrag,
 * gehört das Zertifikat diesem.
 *
 * `services` in der Reihenfolge der Datei, `certs` in der der Dateinamen.
 */
export function certificateUse<T extends { domains: string[] }, S extends { domains: string[] }>(
  certs: readonly T[],
  services: readonly S[]
): Map<T, S[]> {
  const use = new Map<T, S[]>(certs.map((cert) => [cert, []]));
  const add = (cert: T | null, service: S) => {
    const users = cert ? use.get(cert) : undefined;
    if (users && !users.includes(service)) users.push(service);
  };
  const routedTo = (host: string) => services.find((s) => s.domains.some((d) => domainCovers(d, host)));

  for (const service of services) {
    for (const domain of service.domains) {
      add(servedCertificate(certs, domain), service);
      if (!isWildcardDomain(domain)) continue;
      for (const cert of certs) {
        for (const name of cert.domains) {
          if (isWildcardDomain(name) || !domainCovers(domain, name)) continue;
          if (routedTo(name) === service && servedCertificate(certs, name) === cert) add(cert, service);
        }
      }
    }
  }
  return use;
}

/**
 * Welche der übrig bleibenden Dienste dieses Zertifikat noch brauchen.
 *
 * Der Fall, für den es die Prüfung gibt: `app.kunde.example` und `api.kunde.example` sind
 * zwei Einträge auf einem Zertifikat `*.kunde.example`, genau wofür man Wildcards
 * nimmt. Den ersten zu löschen darf dem zweiten das PEM nicht wegnehmen. Ohne
 * die Prüfung täte es das, und auffallen würde es nicht beim Löschen, sondern
 * beim nächsten Start von HAProxy.
 *
 * Im Zweifel bleibt das Zertifikat stehen: ein überzähliges kostet einen
 * Erneuerungseintrag, ein fehlendes nimmt eine fremde Domain offline. Deshalb
 * „deckt ab" und nicht „wird ausgeliefert" (`certificateUse`).
 */
export function certificateUsers<S extends { domains: string[] }>(
  cert: { domains: string[] },
  services: readonly S[]
): S[] {
  return services.filter((service) =>
    service.domains.some((domain) => cert.domains.some((p) => certCovers(p, domain)))
  );
}

/**
 * Wer ein ausgestelltes Zertifikat noch hält: die Dienste, denen HAProxy es
 * ausliefert (`certificateUse` über `files`, die geladenen Dateien in der
 * Reihenfolge der Dateinamen), und die, deren Domains es abdeckt
 * (`certificateUsers`). Leer heißt: es lässt sich auf der Zertifikatsseite
 * löschen. Die Seite und das Löschen fragen beide hier.
 *
 * Beides, weil beides einzeln zu wenig ist. „Ausgeliefert" allein ließe eine
 * Wildcard löschen, unter der Ziele mit eigenem Zertifikat liegen; fiele
 * eins davon weg (`deleteService` räumt es ab), stünde das Ziel ohne da.
 * „Deckt ab" allein übersähe den Dienst auf `*.kunde.example`, dem HAProxy
 * das genaue Zertifikat `app.kunde.example` ausliefert.
 *
 * Ein nie ausgestellter Antrag (`createdAt: null`) hält niemand: er hat kein
 * Zertifikat, deckt nichts ab und hat keine Datei. Eine Datei unter seinem
 * Namen ist hochgeladen und steht dort mit ihren eigenen Diensten.
 */
export function certificateKeepers<S extends { domains: string[] }>(
  cert: AcmeCertificate,
  files: readonly { file: string; domains: string[] }[],
  services: readonly S[]
): S[] {
  if (cert.createdAt === null) return [];
  const name = pemFileName(cert.mainDomain);
  const served = files.find((entry) => entry.file === name);
  const servedTo = served ? (certificateUse(files, services).get(served) ?? []) : [];
  const covering = certificateUsers(cert, services);
  return services.filter((service) => servedTo.includes(service) || covering.includes(service));
}

/**
 * Der Dateiname, unter dem das PEM in `/etc/haproxy/certs` liegt.
 *
 * Für eine Wildcard wird der Stern zum Unterstrich. HAProxy braucht den Namen
 * nicht — es lädt das Verzeichnis als Ganzes und macht die SNI-Zuordnung aus dem
 * Zertifikat selbst; der Name steht deshalb an keiner Stelle in `haproxy.cfg`.
 * Gebraucht wird er beim Löschen und beim Beiseitelegen, und ein Stern in einem
 * Dateinamen ist genau dort ein Zeichen, das man in keinem Shell-Muster haben
 * will. Nicht-Wildcards behalten ihren Namen unverändert.
 */
export function pemFileName(mainDomain: string): string {
  return `${mainDomain.replace(/\*/g, '_')}.pem`;
}
