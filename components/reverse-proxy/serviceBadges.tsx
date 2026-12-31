import {
  BadgeCheck, Bot, Code2, Cookie, CornerUpRight, EyeOff, GitBranch, Globe2, IdCard, KeyRound, Lock, LockKeyhole, Pause, Route, Scale, ShieldAlert, ShieldCheck, ShieldOff, Shrink, SlidersHorizontal, Timer, Users,
} from 'lucide-react';
import { BALANCE_HINTS, BALANCE_LABELS, isWildcardDomain, locksEveryDomain, type HaproxyService, type ServiceHealth } from '@/lib/haproxy/config';
import { countryName } from '@/lib/country-flags';
import type { CountryRule } from '@/lib/haproxy/countries';
import { isOpenToAll, type HaproxyStream } from '@/lib/haproxy/streams';
import type { Translator } from '@/lib/i18n/translate';
import { HEALTH_BADGES, RESERVE_BADGE, type TargetBadge } from './TargetCard';
import type { TargetRow } from './targetList';
import type { ProxyRow } from './types';

const SIZE = 12;

/** Ob das Ziel antwortet. Eine Weiterleitung hat keins: HAProxy antwortet selbst. */
export function healthBadge(service: HaproxyService, health: ServiceHealth, t: Translator['t'], onReserve = false): TargetBadge {
  if (service.redirect) {
    return {
      key: 'health',
      label: t('Weiterleitung'),
      icon: <CornerUpRight size={SIZE} />,
      tooltip: t(service.redirect.keepPath ? '{code}, der Pfad geht mit' : '{code}, ohne den Pfad', {
        code: service.redirect.permanent ? '301' : '302',
      }),
    };
  }
  if (service.paused) {
    return {
      key: 'health',
      label: t('Pausiert'),
      icon: <Pause size={SIZE} />,
      tone: 'warning',
      tooltip: t('Besucher sehen die Wartungsseite.'),
    };
  }
  const { label, tone, tooltip } = onReserve ? RESERVE_BADGE : HEALTH_BADGES[health];
  return { key: 'health', label: t(label), icon: <span className="dot" />, tone, tooltip: t(tooltip) };
}

/**
 * Was Besucher aufhält: die Sperre und die Bot-Prüfung, auch wenn sie nicht am Ziel steht,
 * sondern für alle gilt. Dieselben Marken in der Liste und auf der Karte.
 */
export function protectionBadges(service: HaproxyService, proxy: ProxyRow, translator: Translator): TargetBadge[] {
  const { t, plural } = translator;
  const badges: TargetBadge[] = countryBadge(service, translator);
  const locked = service.lockedDomains;
  if (locked.length > 0) {
    const all = locksEveryDomain(service.domains, locked);
    // Unter einer Wildcard lässt sich eine Domain sperren, die nicht in der Liste steht: dann gibt es kein „von“.
    const listed = locked.every((domain) => service.domains.includes(domain));
    const password = service.passwordLock !== null;
    const users = service.userLock?.users.length ?? null;
    const userGroups = service.userLock?.groups.length ?? 0;
    const names = locked.join(', ');
    const addresses = [...service.allowedIps, ...(service.portal ? [t('angemeldeten Adressen')] : [])].join(', ');
    badges.push({
      key: 'lock',
      tone: 'warning',
      icon: users !== null ? <Users size={SIZE} /> : password ? <KeyRound size={SIZE} /> : <Lock size={SIZE} />,
      label: all
        ? users !== null
          ? [
              ...(users > 0 || userGroups === 0 ? [plural(users, { one: '1 Benutzer', other: '{count} Benutzer' })] : []),
              ...(userGroups > 0 ? [plural(userGroups, { one: '1 Gruppe', other: '{count} Gruppen' })] : []),
            ].join(', ')
          : t(password ? 'Passwort' : 'Bestimmte Adressen')
        : listed
          ? t('{locked} von {total} gesperrt', { locked: locked.length, total: service.domains.length })
          : plural(locked.length, { one: '{count} Domain gesperrt', other: '{count} Domains gesperrt' }),
      tooltip: users !== null
        ? all
          ? t('Nur ausgewählte Benutzer kommen hinein, nach der Anmeldung')
          : t('Anmeldung für: {domains}', { domains: names })
        : password
        ? all
          ? t('Besucher sehen eine Passwortabfrage')
          : t('Passwortabfrage für: {domains}', { domains: names })
        : all
          ? t('Nur erreichbar von {addresses}', { addresses })
          : t('Nur von {addresses} erreichbar: {domains}', { addresses, domains: names }),
    });
  }
  /* Am Ziel selbst ist nichts gesperrt, HAProxy hält Besucher trotzdem auf: die Sperre einer
   * Wildcard trifft jede Domain darunter, auch die eigene eines anderen Ziels. */
  if (service.lockedBy.length > 0) {
    const names = proxy.services
      .filter((other) => service.lockedBy.includes(other.id))
      .flatMap((other) => other.lockedDomains.filter(isWildcardDomain));
    badges.push({
      key: 'locked-by',
      tone: 'warning',
      icon: <Lock size={SIZE} />,
      label: t('Über Wildcard gesperrt'),
      tooltip: t('Die Sperre von {domains} gilt auch hier.', { domains: names.join(', ') }),
    });
  }
  // Eine Weiterleitung beantwortet HAProxy selbst, davor steht keine Prüfung.
  if (!service.redirect && (proxy.botCheck === 'all' || (service.botCheck && proxy.botCheck !== 'off'))) {
    badges.push({
      key: 'bot',
      icon: <Bot size={SIZE} />,
      label: t('Bot-Prüfung'),
      tooltip: t(proxy.botCheck === 'all' ? 'Gilt für alle Ziele, eingestellt unter Schutzregeln' : 'Neue Besucher lösen erst eine kleine Aufgabe.'),
    });
  }
  return badges;
}

/** Aus welchen Ländern jemand an diesen Eintrag kommt, wenn nicht aus allen. */
export function countryBadge({ blockedCountries, allowedCountries }: CountryRule, { t, locale }: Translator): TargetBadge[] {
  const only = allowedCountries.length > 0;
  const codes = only ? allowedCountries : blockedCountries;
  if (codes.length === 0) return [];
  const countries = codes.map((code) => countryName(code, locale)).join(', ');
  return [
    {
      key: 'countries',
      tone: 'warning',
      icon: <Globe2 size={SIZE} />,
      label:
        codes.length === 1
          ? t(only ? 'Nur aus {country}' : 'Nicht aus {country}', { country: countries })
          : t(only ? 'Nur aus {count} Ländern' : 'Nicht aus {count} Ländern', { count: codes.length }),
      tooltip: t(only ? 'Nur Besucher aus diesen Ländern kommen durch: {countries}' : 'Besucher aus diesen Ländern werden abgewiesen: {countries}', { countries }),
    },
  ];
}

/** Der Name eines Ziels in der Liste: seine Domain, der Name einer TCP-Weiterleitung oder ihr Port. */
export function targetTitle(row: Pick<TargetRow, 'name' | 'stream'>, t: Translator['t']): string {
  if (row.name || !row.stream) return row.name;
  return row.stream.port === null ? row.stream.id : t('Port {port} (TCP)', { port: row.stream.port });
}

/** Warum sich ein Ziel nicht bearbeiten lässt. */
export function readOnlyHint(service: HaproxyService, t: Translator['t']): string {
  return service.extras.length > 0
    ? t('Nicht abgebildet: {extras}', { extras: service.extras.join(' · ') })
    : t('Von Hand geändert, deshalb hier nicht zu bearbeiten');
}

/**
 * Wer an eine TCP-Weiterleitung herankommt. Die offene ist die auffälligste Marke: hinter einem
 * durchgereichten Port liegt kein Zertifikat und womöglich keine Anmeldung.
 */
export function streamAccessBadges(stream: HaproxyStream, translator: Translator): TargetBadge[] {
  const { t } = translator;
  const { allowedSources: sources } = stream;
  const countries = countryBadge(stream, translator);
  // Nennt der Eintrag die Länder, aus denen man hineinkommt, steht er nicht jedem offen.
  if (sources.length === 0 && !stream.portal && stream.allowedCountries.length > 0) return countries;
  // Wie bei jeder Website: offen ist der Normalfall, und das Ziel hat sein eigenes Zertifikat.
  if (stream.domains.length > 0 && isOpenToAll(stream)) {
    return [
      ...countries,
      {
        key: 'passthrough',
        icon: <LockKeyhole size={SIZE} />,
        label: t('TLS durchgereicht'),
        tooltip: t('HAProxy öffnet die Verbindung nicht. Das Zertifikat liegt beim Ziel.'),
      },
    ];
  }
  if (isOpenToAll(stream)) {
    return [...countries, {
      key: 'open',
      tone: 'danger',
      icon: <ShieldOff size={SIZE} />,
      label: t('Von überall'),
      tooltip: t(
        'Der Port nimmt Verbindungen von jeder Adresse an, sobald die Firewall ihn durchlässt. Geprüft wird dann nur noch vom Ziel selbst.'
      ),
    }];
  }
  if (sources.length === 0) {
    return [...countries, { key: 'limited', tone: 'warning', icon: <Users size={SIZE} />, label: t('Angemeldete Adressen'), tooltip: t('Erreichbar nach der Anmeldung am Captive Portal, sonst zu.') }];
  }
  return [...countries, {
    key: 'limited',
    tone: 'warning',
    icon: <ShieldAlert size={SIZE} />,
    label: sources.length === 1 ? sources[0] : t('{count} Absender', { count: sources.length }),
    tooltip: stream.portal
      ? t('Nur erreichbar von {addresses} und von angemeldeten Adressen.', { addresses: sources.join(', ') })
      : t('Nur erreichbar von {addresses}. Alles andere wird abgewiesen, bevor ein Byte gelesen wird.', {
          addresses: sources.join(', '),
        }),
  }];
}

/** Alles Übrige, was an einem Ziel eingestellt ist. */
export function extraBadges(service: HaproxyService, proxy: ProxyRow, readOnlyReason: string, t: Translator['t']): TargetBadge[] {
  const surface = proxy.surface?.serviceId === service.id ? proxy.surface : null;
  const headers = [
    ...service.responseHeaders.map((rule) => t('Antwort: {name}', { name: rule.name })),
    ...service.requestHeaders.map((rule) => t('Anfrage: {name}', { name: rule.name })),
  ];
  const badges: (TargetBadge | false)[] = [
    /* Verdeckt: eine Wildcard weiter oben passt schon, HAProxy nimmt die erste Weiche, und
     * dieser Eintrag antwortet nie. `haproxy -c` findet daran nichts. */
    service.shadowedBy !== null && {
      key: 'shadowed',
      tone: 'danger',
      icon: <EyeOff size={SIZE} />,
      label: t('Verdeckt'),
      tooltip: t(
        'Ein anderes Ziel („{other}“) bedient diese Domains schon. Dieses hier wird nie erreicht.',
        { other: service.shadowedBy }
      ),
    },
    surface !== null && {
      key: 'surface',
      icon: <ShieldCheck size={SIZE} />,
      label: t('Oberfläche von Strix'),
      tooltip: t('Strix ist über dieses Ziel erreichbar ({url}). Es lässt sich nicht entfernen.', { url: surface.url }),
    },
    !service.editable && { key: 'readonly', icon: <EyeOff size={SIZE} />, label: t('Nur lesbar'), tooltip: readOnlyReason },
    service.balance !== null && service.servers.filter((server) => !server.backup).length > 1 && {
      key: 'balance',
      icon: <Scale size={SIZE} />,
      label: t(BALANCE_LABELS[service.balance]),
      tooltip: t(BALANCE_HINTS[service.balance]),
    },
    service.sticky && {
      key: 'sticky',
      icon: <Cookie size={SIZE} />,
      label: t('Sitzungsbindung'),
      tooltip: t(
        'Ein Besucher bleibt über einen Cookie bei dem Ziel, auf dem er gelandet ist. HAProxy setzt ihn selbst und nimmt ihn aus der Anfrage, bevor sie hinten ankommt.'
      ),
    },
    service.routes.length > 0 && {
      key: 'routes',
      icon: <GitBranch size={SIZE} />,
      label: t(service.routes.length === 1 ? 'Ein Pfad' : '{count} Pfade', { count: service.routes.length }),
      tooltip: service.routes
        .map((route) => `${route.paths.join(' ')} → ${route.servers.map((server) => server.target).join(', ')}${route.rewrite ? ` (${route.rewrite.from} → ${route.rewrite.to})` : ''}`)
        .join(' · '),
    },
    service.rewrite !== null && {
      key: 'rewrite',
      icon: <Route size={SIZE} />,
      label: t('Pfad umgeschrieben'),
      tooltip: `${service.rewrite.from} → ${service.rewrite.to}`,
    },
    service.compression && {
      key: 'compression',
      icon: <Shrink size={SIZE} />,
      label: t('Komprimiert'),
      tooltip: t('Textantworten kommen gepackt beim Besucher an.'),
    },
    headers.length > 0 && { key: 'headers', icon: <SlidersHorizontal size={SIZE} />, label: t('Header'), tooltip: headers.join(' · ') },
    service.clientCert !== null && {
      key: 'client-cert',
      icon: <BadgeCheck size={SIZE} />,
      label: t('Client-Zertifikat'),
      tooltip: service.clientCert.required
        ? t('Hinein kommt nur, wer ein Zertifikat von {ca} hat.', { ca: service.clientCert.ca })
        : t('HAProxy fragt nach einem Zertifikat von {ca} und lässt auch ohne durch.', { ca: service.clientCert.ca }),
    },
    service.custom !== null && {
      key: 'custom',
      icon: <Code2 size={SIZE} />,
      label: t('Eigene Zeilen'),
      tooltip: t('An diesem Ziel stehen eigene HAProxy-Zeilen, siehe Erweitert.'),
    },
    service.userHeaders !== null && {
      key: 'user-headers',
      icon: <IdCard size={SIZE} />,
      label: t('Benutzer in Kopfzeilen'),
      tooltip: t('Das Ziel bekommt den angemeldeten Benutzer: {names}', { names: Object.values(service.userHeaders).filter(Boolean).join(', ') }),
    },
    service.tunnel && {
      key: 'tunnel',
      icon: <Timer size={SIZE} />,
      label: t('Lange Verbindungen'),
    },
  ];
  return badges.filter((badge): badge is TargetBadge => badge !== false);
}
