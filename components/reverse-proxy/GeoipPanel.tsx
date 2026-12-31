'use client';

import { useCallback, useRef, useState } from 'react';
import ErrorNote from '@/components/ErrorNote';
import { ExternalLink, ListTree, Loader2, RefreshCw, RotateCcw, Upload } from 'lucide-react';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { useApp } from '@/components/AppShell';
import { useToast } from '@/components/Toast';
import { useConfirm } from '@/components/ConfirmDialog';
import { errorText } from '@/components/errorText';
import { useMountedLoad } from '@/components/useMountedLoad';
import { usePolling } from '@/components/usePolling';
import { SkeletonRows } from '@/components/Skeleton';
import type { GeoipOverview } from '@/lib/geoip/fetch';
import SwitchRow from '@/components/SwitchRow';
import { NETWORK_KINDS, NETWORK_SOURCES, type NetworkKind } from '@/lib/geoip/network-sources';
import { formatDateTimeMedium, formatNumber, MISSING, msgid, type Locale, type Translator } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';

/**
 * Woraus Strix liest, woher ein Besucher kommt: die Tabellen der Länder und Netzbetreiber und die
 * Listen der Netze (`lib/geoip/network-sources.ts`), mit Umfang, Stand und Quelle. Strix holt alle
 * selbst. Der Upload steht hinten, er ist für Server, die nicht nach außen dürfen.
 *
 * Der Stand einer hochgeladenen Datei kommt aus ihrem Namen (`dbip-country-lite-2026-08.csv.gz`),
 * in der CSV steht er nicht. Das Hochladedatum zu nehmen wäre falsch: wer eine ein Jahr alte
 * Datei von heute hochlädt, hätte danach einen grünen Haken ohne Deckung.
 */

const ORIGIN_LABELS: Record<GeoipOverview['origin'], string> = {
  fetched: msgid('Von db-ip.com geholt'),
  uploaded: msgid('Von Hand hochgeladen'),
  bundled: msgid('Mit Strix mitgeliefert'),
  none: msgid('Keine'),
};

/** Der eine Satz unter dem Titel: was gilt, und ob es sich von selbst erneuert. */
function summary(status: GeoipOverview, t: Translator['t']): string {
  const renewal = t(
    status.autoRefresh ? 'Wird jeden Monat selbsttätig erneuert.' : 'Das selbsttätige Erneuern ist abgeschaltet.'
  );
  if (status.origin === 'none') return t('Keine Tabelle vorhanden. {renewal}', { renewal });
  return t('Stand {version}. {renewal}', { version: status.version ?? t('unbekannt'), renewal });
}

function ranges(locale: Locale, t: Translator['t'], v4: number, v6: number): string {
  return t('{v4} IPv4 · {v6} IPv6', { v4: formatNumber(locale, v4), v6: formatNumber(locale, v6) });
}

export default function GeoipPanel() {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const confirm = useConfirm();
  const { t, plural, locale } = useT();
  const formatTime = (iso: string) => formatDateTimeMedium(locale, iso);

  const [status, setStatus] = useState<GeoipOverview | null>(null);

  function countryState({ version, ageDays, stale }: GeoipOverview): string {
    const age = ageDays === null ? null : plural(ageDays, { one: '{count} Tag alt', other: '{count} Tage alt' });
    return [version ?? t('Unbekannt'), age, stale ? t('veraltet') : null].filter(Boolean).join(', ');
  }

  /** Woher diese Fassung stammt, und wer sie wann hochgeladen hat. */
  function countryNote({ origin, uploadedAt, uploadedBy }: GeoipOverview): string {
    const label = t(ORIGIN_LABELS[origin]);
    if (!uploadedAt || (origin !== 'fetched' && origin !== 'uploaded')) return label;
    return uploadedBy
      ? t('{label}, {time} von {user}', { label, time: formatTime(uploadedAt), user: uploadedBy })
      : t('{label}, {time}', { label, time: formatTime(uploadedAt) });
  }
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState<'refresh' | 'switch' | 'upload' | 'reset' | null>(null);
  /** Nur die Prüfung des Dateinamens vor dem Senden. Was der Server antwortet, ist eine Meldung. */
  const [formError, setFormError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch('/api/geoip');
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      setStatus(data.data as GeoipOverview);
      setLoadFailed(false);
    } catch {
      // Nur der erste Fehlschlag wird gezeigt (siehe unten): danach steht der
      // letzte bekannte Zustand da, und der nächste Takt versucht es wieder.
      setLoadFailed(true);
    }
  }, [apiFetch]);

  useMountedLoad(load);
  // Der Scheduler holt nachts. Ein offener Tab soll das am Morgen zeigen.
  usePolling(load, 60_000);

  async function refresh() {
    setBusy('refresh');
    try {
      const res = await apiFetch('/api/geoip/refresh', { method: 'POST' });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      const next = data.data as GeoipOverview & { changed: boolean };
      setStatus(next);
      setFormError('');
      notify(
        next.changed
          ? {
              variant: 'success',
              title: t('Tabellen auf Stand {version}', { version: next.version ?? t('unbekannt') }),
              message: t('Länder und Netzbetreiber von db-ip.com geholt.'),
            }
          : {
              variant: 'info',
              title: t('Die Tabellen sind aktuell'),
              message: t('Stand {version}. Eine neuere Datei gibt es bei DB-IP noch nicht.', {
                version: next.version ?? t('unbekannt'),
              }),
            }
      );
    } catch (err) {
      notify({
        variant: 'error',
        title: t('Erneuern fehlgeschlagen'),
        message: errorText(err, t('Unbekannter Fehler.')),
      });
      // Der gescheiterte Versuch steht jetzt am Zustand, und der soll dastehen.
      await load();
    } finally {
      setBusy(null);
    }
  }

  async function setAutoRefresh(enabled: boolean) {
    setBusy('switch');
    try {
      const res = await apiFetch('/api/geoip', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoRefresh: enabled }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      setStatus(data.data as GeoipOverview);
      setFormError('');
      notify({
        variant: 'success',
        message: t(
          enabled ? 'Strix erneuert die Tabellen wieder selbst.' : 'Strix lädt die Tabellen nicht mehr selbst.'
        ),
      });
    } catch (err) {
      notify({
        variant: 'error',
        title: t('Umschalten fehlgeschlagen'),
        message: errorText(err, t('Unbekannter Fehler.')),
      });
    } finally {
      setBusy(null);
    }
  }

  async function upload(file: File) {
    setFormError('');
    const version = /(\d{4}-\d{2})/.exec(file.name)?.[1];
    if (!version) {
      setFormError(
        t(
          '„{file}“ nennt keinen Stand. Erwartet wird der Monat im Dateinamen, so wie DB-IP ihn ausliefert: dbip-country-lite-2026-08.csv.gz',
          { file: file.name }
        )
      );
      return;
    }

    setBusy('upload');
    try {
      const res = await apiFetch(`/api/geoip?version=${encodeURIComponent(version)}`, {
        method: 'POST',
        // Roh und nicht als FormData: es ist eine Datei und kein Formular.
        headers: { 'Content-Type': 'application/octet-stream' },
        body: await file.arrayBuffer(),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      const next = data.data as GeoipOverview & { imported: 'country' | 'asn' };
      setStatus(next);
      notify({
        variant: 'success',
        message: t(next.imported === 'asn' ? 'Betreiber-Tabelle auf Stand {version}.' : 'Länder-Tabelle auf Stand {version}.', {
          version,
        }),
      });
    } catch (err) {
      notify({
        variant: 'error',
        title: t('Hochladen fehlgeschlagen'),
        message: errorText(err, t('Die Datei konnte nicht gelesen werden.')),
      });
    } finally {
      setBusy(null);
    }
  }

  async function reset() {
    const ok = await confirm({
      title: t('Auf die mitgelieferte Tabelle zurück?'),
      message: t(
        status?.autoRefresh
          ? 'Danach gilt die mitgelieferte Fassung. Sie ist in der Regel älter. Beim nächsten selbsttätigen Abruf holt Strix wieder die aktuelle.'
          : 'Danach gilt wieder die mitgelieferte Fassung. Sie ist in der Regel älter, die Länder in der Statistik werden dadurch ungenauer. Sonst ändert sich nichts.'
      ),
      confirmLabel: t('Zurücksetzen'),
      variant: 'warning',
    });
    if (!ok) return;

    setBusy('reset');
    try {
      const res = await apiFetch('/api/geoip', { method: 'DELETE' });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      setStatus(data.data as GeoipOverview);
      setFormError('');
      notify({ variant: 'success', message: t('Es gilt wieder die mitgelieferte Tabelle.') });
    } catch (err) {
      notify({
        variant: 'error',
        title: t('Zurücksetzen fehlgeschlagen'),
        message: errorText(err, t('Das hat nicht geklappt.')),
      });
    } finally {
      setBusy(null);
    }
  }

  const kindRow = (kind: NetworkKind) => {
    const { label, text, credit, homepage } = NETWORK_SOURCES[kind];
    const list = status?.kinds.lists[kind];
    return {
      name: t(label),
      text: t(text),
      size: list ? t('{count} Netze', { count: formatNumber(locale, list.count) }) : MISSING,
      state: list ? formatTime(list.at) : t('Noch keine Liste'),
      note: null,
      source: credit,
      href: homepage,
    };
  };
  // Der Wortlaut „IP Geolocation by DB-IP“ ist durch die Lizenz vorgegeben.
  const dbip = { source: 'IP Geolocation by DB-IP, CC BY 4.0', href: 'https://db-ip.com' };
  const rows = status
    ? [
        {
          name: t('Länder'),
          text: t('Für die Statistik und die Ländersperre.'),
          size: status.v4Count === null || status.v6Count === null ? t('Unbekannt') : ranges(locale, t, status.v4Count, status.v6Count),
          state: countryState(status),
          note: countryNote(status),
          ...dbip,
        },
        {
          name: t('Netzbetreiber'),
          text: t('Wem das Netz einer Adresse gehört.'),
          size: status.operators ? formatNumber(locale, status.operators.count) : MISSING,
          state: status.operators?.version ?? t('Noch keine Tabelle'),
          note: null,
          ...dbip,
        },
        ...NETWORK_KINDS.map(kindRow),
      ]
    : [];

  const overridden = status?.origin === 'fetched' || status?.origin === 'uploaded';

  return (
    <div className="card sys-block">
      <div className="card-header">
        <div>
          <h2 className="card-title">
            <ListTree size={17} />
            {t('Listen und Tabellen')}
            <InfoHint
              text={t(
                'Daraus liest Strix zu einer Adresse das Land, den Betreiber ihres Netzes und ob dahinter ein VPN, Tor, ein Rechenzentrum oder eine Suchmaschine steht. Nachgeschlagen wird in Strix selbst: keine Besucheradresse geht an einen fremden Dienst.'
              )}
            />
          </h2>
          {status && <p className="card-subtitle">{summary(status, t)}</p>}
        </div>
        {status && (
          <button className="btn btn-primary btn-sm" onClick={refresh} disabled={busy !== null}>
            {busy === 'refresh' ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
            {t('Jetzt erneuern')}
          </button>
        )}
      </div>

      {!status ? (
        loadFailed ? (
          <div className="alert alert-danger">
            {t('Der Zustand der Länder-Tabelle konnte nicht geladen werden.')}
          </div>
        ) : (
          <SkeletonRows count={2} />
        )
      ) : (
        <>
          {status.lastAttemptError ? (
            <div className="alert alert-danger sys-block">
              <span>
                <strong>
                  {status.lastAttemptAt
                    ? t('Der letzte Abruf am {time} ist gescheitert.', { time: formatTime(status.lastAttemptAt) })
                    : t('Der letzte Abruf ist gescheitert.')}
                </strong>{' '}
                {t(status.lastAttemptError)}
                {status.autoRefresh ? ` ${t('Strix versucht es einmal am Tag wieder.')}` : ''}
              </span>
            </div>
          ) : (
            status.stale &&
            status.origin !== 'none' && (
              <div className="alert alert-warning sys-block">
                <span>
                  <strong>{t('Die Tabelle ist veraltet.')}</strong>{' '}
                  {t('Adressbereiche werden laufend neu vergeben, die Länder in der Statistik stimmen mit der Zeit seltener.')}
                </span>
              </div>
            )
          )}

          {status.kinds.error && (
            <div className="alert alert-warning sys-block">
              <span>
                <strong>{t('Nicht alle Netzlisten kamen an.')}</strong> {status.kinds.error}{' '}
                {t('Bis zum nächsten Versuch gelten die vorigen.')}
              </span>
            </div>
          )}

          <div className="table-wrap">
            <table className="table table-cards">
              <thead>
                <tr>
                  <th>{t('Liste')}</th>
                  <th>{t('Umfang')}</th>
                  <th>{t('Stand')}</th>
                  <th>{t('Quelle')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.name}>
                    <td data-label="primary">
                      <strong>{row.name}</strong>
                      <div className="detail-sub">{row.text}</div>
                    </td>
                    <td data-label={t('Umfang')}>{row.size}</td>
                    <td data-label={t('Stand')}>
                      {row.state}
                      {row.note && <div className="detail-sub">{row.note}</div>}
                    </td>
                    <td data-label={t('Quelle')}>
                      <a href={row.href} target="_blank" rel="noopener noreferrer">
                        {row.source}
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="detail-block">
            <SwitchRow
              label={
                <>
                  {t('Selbsttätig erneuern')}
                  <InfoHint
                    text={t(
                      'Die Tabellen für Länder und Netzbetreiber stellt DB-IP am Monatsanfang ein. Die Netzlisten holt Strix jeden Tag von den Quellen in der Tabelle. Besucheradressen verlassen den Server dabei nicht. Abgeschaltet bleibt alles auf seinem Stand, bis es von Hand erneuert wird.'
                    )}
                  />
                </>
              }
              hint={
                <>
                  {t('Tabellen holt Strix einmal im Monat, Netzlisten einmal am Tag.')}
                  {status.lastAttemptAt && ` ${t('Zuletzt versucht: {time}.', { time: formatTime(status.lastAttemptAt) })}`}
                </>
              }
              checked={status.autoRefresh}
              disabled={busy !== null}
              onChange={(next) => void setAutoRefresh(next)}
            />
          </div>

          <div className="detail-block">
            <div className="form-group">
              <label className="form-label">
                {t('Von Hand hochladen')}
                <InfoHint
                  text={t(
                    'Der Datensatz „IP to Country Lite“ oder „IP to ASN Lite“ von DB-IP, monatlich und kostenlos. Welcher es ist, erkennt Strix. Die Datei wird genommen, wie sie kommt: gepackt (.csv.gz) oder ausgepackt. Der Monat muss im Dateinamen stehen, nur dort ist der Stand vermerkt.'
                  )}
                />
              </label>
              <span className="form-hint">{t('Für Server ohne Zugang nach außen.')}</span>

              {formError && <div className="alert alert-danger"><ErrorNote text={formError} /></div>}

              <input
                ref={fileInput}
                type="file"
                accept=".gz,.csv"
                style={{ display: 'none' }}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  // Sonst meldet der Browser keine Änderung, wenn dieselbe Datei noch einmal gewählt wird.
                  event.target.value = '';
                  if (file) void upload(file);
                }}
              />
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={() => fileInput.current?.click()}
                  disabled={busy !== null}
                >
                  {busy === 'upload' ? <Loader2 size={15} className="spin" /> : <Upload size={15} />}
                  {t('Datei wählen')}
                </button>
                <a
                  className="btn btn-ghost btn-sm"
                  href={status.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t('Datensatz bei DB-IP')}
                  <ExternalLink size={15} />
                </a>
                {overridden && (
                  <button className="btn btn-ghost btn-sm" onClick={reset} disabled={busy !== null}>
                    {busy === 'reset' ? <Loader2 size={15} className="spin" /> : <RotateCcw size={15} />}
                    {t('Auf mitgelieferte zurück')}
                  </button>
                )}
              </div>
            </div>
          </div>

        </>
      )}
    </div>
  );
}
