import type { Dictionary } from './index';

/** Der Rahmen: Seitenleiste, Suche, Bausteine aus `ui/`, Fehlerseiten der Oberfläche. */
export const shell: Dictionary = {
  // Seitenleiste (`components/Sidebar.tsx`), auch Titel im Browser und Seiten der Suche
  'Übersicht': 'Overview',
  'Reverse-Proxy': 'Reverse proxy',
  'Globale Einstellungen': 'Global settings',
  'Ziele': 'Targets',
  'Statistik': 'Statistics',
  'Zertifikate': 'Certificates',
  'Logs': 'Logs',
  'DNS': 'DNS',
  'API und MCP': 'API & MCP',
  'Fehlerseiten': 'Error pages',
  'Einstellungen': 'Settings',
  'System': 'System',
  'Updates': 'Updates',
  'Sicherung': 'Backup',
  'Benachrichtigungen': 'Notifications',
  'Allgemein': 'General',
  'Benutzer': 'Users',
  'Konto': 'Account',
  'Seitenleiste': 'Sidebar',
  'Navigation öffnen': 'Open navigation',
  'Navigation schließen': 'Close navigation',
  'Enthält die aktuelle Seite': 'Contains the current page',
  '{count} offen': '{count} pending',
  'Abmelden': 'Sign out',
  'Zum Inhalt springen': 'Skip to content',
  'Wird geladen': 'Loading',

  // Globale Suche
  'Suchen': 'Search',
  'Kein Treffer': 'No match',
  'Suche öffnen': 'Open search',
  'Strg K': 'Ctrl K',
  'Strg': 'Ctrl',
  'Globale Suche': 'Global search',
  'Seiten': 'Pages',
  'TCP-Weiterleitungen': 'TCP forwards',
  'Mindestens {count} Zeichen eingeben.': 'Type at least {count} characters.',
  'Suche läuft…': 'Searching…',
  'Keine Treffer für „{query}“.': 'No results for “{query}”.',
  '{keys} zum Öffnen': '{keys} to open',
  '{key} zum Schließen': '{key} to close',

  // Laufende Vorgänge (`components/ActivityIndicator.tsx`)
  'Laufende Vorgänge': 'Running tasks',

  // Bausteine aus `ui/tool/`
  'Zum Bestätigen abtippen:': 'Type to confirm:',
  'Kennung kopieren': 'Copy identifier',
  'Bitte auswählen…': 'Please select…',
  'Keine Einträge vorhanden': 'No entries',
  'Meldungen': 'Notifications',
  'Meldung schließen': 'Dismiss notification',

  // Diagramme (`ui/charts/`)
  'Keine Daten.': 'No data.',
  'Summe': 'Total',
  'Für diesen Zeitraum liegen keine Messwerte vor.': 'There are no measurements for this period.',

  // Fehlerseiten der Oberfläche und Kopf des Dokuments
  'Weboberfläche für HAProxy mit automatischen Zertifikaten': 'Web interface for HAProxy with automatic certificates',
  'Seite nicht gefunden': 'Page not found',
  'Unter dieser Adresse gibt es in Strix nichts. Vielleicht ist der Link veraltet oder falsch geschrieben.':
    'There is nothing in Strix at this address. The link may be outdated or mistyped.',
  'Zur Übersicht': 'Go to overview',
  'Das hat nicht geklappt': 'That did not work',
  'Sprache': 'Language',
  'Sprache: {name}': 'Language: {name}',
  'Diese Seite ist abgestürzt': 'This page crashed',
  'Der Server hat einen Fehler gemeldet. Was geschehen ist, steht im Log des Containers strix, Kennung {digest}.':
    'The server reported an error. The log of the strix container says what happened, ID {digest}.',
  'Der Fehler ist in Ihrem Browser aufgetreten, nicht auf dem Server.': 'The error occurred in your browser, not on the server.',
  'Andere Adresse als eingetragen': 'Different address than configured',
  'Sie nutzen Strix unter {here}, eingetragen ist {saved}. Passkeys und Links in Mails gelten nur für die eingetragene Adresse.': 'You are using Strix at {here}, but {saved} is configured. Passkeys and links in emails only work for the configured address.',
  'Adresse anpassen': 'Update address',
  "DNS-Zonen": "DNS zones",
  "Zugriffe dieser Adresse": "Requests from this address",
  "Seiten, Einstellungen, Domains, Adressen": "Pages, settings, domains, addresses",
  "Seite der Passwortabfrage": "Password prompt page",
  "Eigenes Logo": "Custom logo",
  "Aus einer haproxy.cfg importieren": "Import from a haproxy.cfg",
  "Ein HAProxy vom Host übernehmen": "Take over an HAProxy from the host",
  "Fehlgeschlagene Vorgänge": "Failed runs",
  "Gestörte Ziele": "Targets with problems",
  "Das Konto ließ sich nicht laden.": "The account could not be loaded.",
  "Zu dieser Adresse gibt es kein Konto": "There is no account for this address",
  "Zuletzt getan": "Recent activity",
  "Alles im Audit-Log": "Everything in the audit log",
  // Wo eine Einstellung steht, in der Suche
  'Ziele, im Ziel unter „Ziel“': 'Targets, in the target under “Target”',
  'Ziele, im Ziel unter „Zugriff und Schutz“': 'Targets, in the target under “Access and protection”',
  'Ziele, im Ziel unter „Erweitert“': 'Targets, in the target under “Advanced”',
  'Passwort, Benutzer oder IP verlangen': 'Require a password, user or IP',
  'Allgemein, an und aus': 'General, on and off',
};
