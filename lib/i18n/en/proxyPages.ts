import type { Dictionary } from './index';

/** Reverse-Proxy, Seiten (`app/(app)/reverse-proxy/`). */
export const proxyPages: Dictionary = {
  // Allgemein auf mehreren Seiten des Bereichs
  'Die Reverse-Proxy-Ziele konnten nicht geladen werden.': 'The reverse proxy targets could not be loaded.',
  'HAProxy antwortet nicht': 'HAProxy is not responding',
  'Schritte ansehen': 'View steps',
  'Ändern fehlgeschlagen': 'Change failed',
  'Die TCP-Weiterleitung konnte nicht entfernt werden.': 'The TCP forward could not be removed.',
  'Das Ziel konnte nicht entfernt werden.': 'The target could not be removed.',
  'Ersetzen fehlgeschlagen': 'Replacing failed',
  'Beantragen fehlgeschlagen': 'Request failed',
  'Endgültig entfernen': 'Remove permanently',
  'Gruppe anlegen': 'Create group',
  'Gruppe entfernen': 'Remove group',
  'Konfiguration importieren': 'Import configuration',
  'Dienst': 'Service',
  'Dienste': 'Services',
  '{count} Ziel': '{count} target',
  '{count} Ziele': '{count} targets',
  'keine': 'none',

  // Übersicht (`page.tsx`)
  'Der Stand des Vorgangs ließ sich nicht abfragen. Die Schritte stehen in den Logs.': 'The state of the task could not be read. The steps are in the logs.',
  'Die Gruppe konnte nicht angelegt werden.': 'The group could not be created.',
  'Welche Domain auf welches Ziel zeigt.':
    'Which domain points to which target.',
  'HAProxy nicht gefunden': 'HAProxy not found',
  'Diese Seite liest die Konfiguration unter {path}. Ob HAProxy läuft, steht in der {overview}.':
    'This page reads the configuration at {path}. The {overview} shows whether HAProxy is running.',
  'Ein Eintrag steht außerhalb der verwalteten Blöcke und gehört damit zu keiner Gruppe. Er wird hier nicht angezeigt und nicht angefasst. Wichtig ist nur, dass es ihn gibt: seine Domains sind vergeben.':
    'One entry is outside the managed blocks and therefore belongs to no group. It is not shown or touched here. What matters is that it exists: its domains are taken.',
  '{count} Einträge stehen außerhalb der verwalteten Blöcke und gehören damit zu keiner Gruppe. Sie werden hier nicht angezeigt und nicht angefasst. Wichtig ist nur, dass es sie gibt: ihre Domains sind vergeben.':
    '{count} entries are outside the managed blocks and therefore belong to no group. They are not shown or touched here. What matters is that they exist: their domains are taken.',
  'Dieser Server': 'This server',
  'Nur a-z, 0-9, _ und -. Lässt sich danach nicht umbenennen.':
    'Only a-z, 0-9, _ and -. Cannot be renamed afterwards.',

  // Seite „Ziele“, Handlungen an einem Ziel
  'Eintrag nicht gefunden': 'Entry not found',
  'Sperre von „{id}“ lösen': 'Unlock “{id}”',
  '„{id}“ mit Passwort sperren': 'Lock “{id}” with a password',
  '„{id}“ auf Adressen beschränken':
    'Restrict “{id}” to addresses',
  'Reverse-Proxy-Ziel entfernen?': 'Remove reverse proxy target?',
  'Danach ist {domains} nicht mehr erreichbar. Zertifikat und Erneuerung gehen mit weg.':
    '{domains} is no longer reachable afterwards. Its certificate and renewal are removed too.',
  'Die Pfad-Regel ({paths}) geht mit.': 'The path rule ({paths}) goes with it.',
  'Die {count} Pfad-Regeln ({paths}) gehen mit.': 'The {count} path rules ({paths}) go with it.',
  'DNS-Einträge ebenfalls entfernen': 'Also remove DNS records',
  'Zum Bestätigen die Dienst-ID abtippen:': 'Type the service ID to confirm:',
  'Ziel „{id}“ entfernen': 'Remove target “{id}”',
  'TCP-Weiterleitung entfernen?': 'Remove TCP forward?',
  'Port {port} nimmt danach keine Verbindungen mehr an, und was gerade darüber läuft, bricht ab.':
    'Port {port} no longer accepts connections afterwards, and whatever is using it is cut off.',
  'Zum Bestätigen die Kennung abtippen:': 'Type the identifier to confirm:',
  'TCP-Weiterleitung „{id}“ entfernen': 'Remove TCP forward “{id}”',
  'Gruppe „{name}“ entfernen?': 'Remove group “{name}”?',
  'Die Gruppe ist leer, es geht also nichts offline.':
    'The group is empty, so nothing goes offline.',
  'Die Gruppe konnte nicht entfernt werden.': 'The group could not be removed.',
  'Gruppe nicht gefunden': 'Group not found',
  'Suche leeren': 'Clear search',
  'Alle Typen': 'All types',
  'Nicht entfernbar: hier liegt das Ziel der Oberfläche von Strix': 'Cannot be removed: the target of the Strix interface is here',
  'Zertifikate sind nicht eingerichtet':
    'Certificates are not set up',
  'Für einen Eintrag mit Domain braucht es ein Zertifikat, und die lassen sich gerade nicht ausstellen. Der Grund steht in der Übersicht. Eine TCP-Weiterleitung geht trotzdem.':
    'An entry with a domain needs a certificate, and none can be issued right now. The reason is on the overview. A TCP forward still works.',

  // Statistik (`statistiken/page.tsx`)
  'Letzte 6 Stunden': 'Last 6 hours',
  'Letzte 24 Stunden': 'Last 24 hours',
  'Letzte 3 Tage': 'Last 3 days',
  'Letzte 7 Tage': 'Last 7 days',
  'Letzte 14 Tage': 'Last 14 days',
  'Letzte 30 Tage': 'Last 30 days',
  '2xx erfolgreich': '2xx successful',
  '3xx weitergeleitet': '3xx redirected',
  'Andere': 'Other',
  '4xx Anfragefehler': '4xx client errors',
  '5xx Serverfehler': '5xx server errors',
  'Ausgehend': 'Outgoing',
  'Eingehend': 'Incoming',
  'Antwort des Ziels': 'Target response',
  'Gesamt': 'Total',
  'Warteschlange': 'Queue',
  'Abgewiesen': 'Denied',
  'Wiederholt': 'Retried',
  'Anfragen': 'Requests',
  'Die Zeitreihe konnte nicht geladen werden.': 'The time series could not be loaded.',
  'Die Zugriffe konnten nicht ausgewertet werden.': 'The requests could not be analyzed.',
  'Alle Dienste': 'All services',
  'Statistik: {scope}': 'Statistics: {scope}',
  // Live-Kennzahlen (components/reverse-proxy/LiveTraffic.tsx), auch auf der Übersicht
  'Die Live-Werte konnten nicht geladen werden.': 'The live figures could not be loaded.',
  'Live': 'Live',
  'Noch keine Messung. Strix liest die Zähler von HAProxy jede Minute.': 'No measurement yet. Strix reads the HAProxy counters every minute.',
  'Letzte Messung {ago}. Seitdem kam keine neue.': 'Last measurement {ago}. None since.',
  'Messung von {time}': 'Measured at {time}',
  'Sekundenwerte, Stand {time}': 'Per-second figures as of {time}',
  'Solange diese Seite offen ist, liest Strix die Zähler von HAProxy jede Sekunde. Anfragen und Datenrate gelten für die letzten {seconds} Sekunden, die Fehlerquoten für die letzten {minutes} Minuten. Fehlt ein Sekundenwert, steht der aus der letzten Minute da. Die Linie zeigt die letzte halbe Stunde, ein Punkt je Minute.':
    'While this page is open, Strix reads the HAProxy counters every second. Requests and data rates cover the last {seconds} seconds, the error rates the last {minutes} minutes. If a per-second figure is missing, the one from the last minute is shown. The line shows the last half hour, one point per minute.',
  'Anfragen pro Sekunde': 'Requests per second',
  'Ausgehend, an die Besucher': 'Outgoing, to visitors',
  'Eingehend, von den Besuchern': 'Incoming, from visitors',
  'Ø Antwortzeit der Ziele': 'Avg. response time of targets',
  'Offene Verbindungen': 'Open connections',
  'Serverfehler (5xx) in {minutes} Min. · 4xx: {share}': 'Server errors (5xx) in {minutes} min · 4xx: {share}',
  'Nur dieser Dienst: Zahlen aus HAProxys Statistik, Zugriffe aus dem Log.':
    'This service only: numbers from HAProxy’s statistics, requests from the log.',
  'Was über HAProxy läuft: Anfragen, Antwortzeiten, Menge und wer zugreift.':
    'What runs through HAProxy: requests, response times, volume, and who is accessing.',
  'Die Zeitreihe fängt gerade erst an.': 'The time series is just getting started.',
  'HAProxy liefert Zählerstände seit dem Start seines Prozesses, kein Fenster. Ein Balken ist immer die Differenz zweier Proben. Die offenen Verbindungen stehen deshalb schon da, Anfragen, Statuscodes und übertragene Menge ab der zweiten Runde. Erfasst wird jede Minute.':
    'HAProxy reports counters since its process started, not a window. Each value is the difference between two samples. Open connections are therefore already shown, requests, status codes, and transferred volume from the second round on. Data is collected every minute.',
  'Serverfehler (5xx)': 'Server errors (5xx)',
  'Ø Antwortzeit': 'Avg. response time',
  'IP-Adressen': 'IP addresses',
  'Länder': 'Countries',
  'Anfragen nach Statusklasse': 'Requests by status class',
  'Summe je {minutes} Minuten, je Klasse eine Linie. Das Gesamtaufkommen steht als Kennzahl oben.':
    'Total per {minutes} minutes, one line per class. The overall volume is shown as a figure above.',
  'Übertragene Menge': 'Transferred volume',
  'Aus Sicht des Proxys: ausgehend ist, was an die Besucher ging. Zwei Richtungen, deshalb zwei Linien und kein Stapel: ihre Summe bedeutet nichts.':
    'From the proxy’s point of view: outgoing is what went to visitors. Two directions, so two lines and no stack: their sum means nothing.',
  'Antwortzeiten': 'Response times',
  'Gleitende Mittel über die letzten 1024 Antworten, wie HAProxy sie führt, keine Summen.':
    'Moving averages over the last 1024 responses, as HAProxy keeps them, not totals.',
  'So lange brauchen die Ziele im Mittel für eine Antwort. Ziele mit vielen Anfragen zählen mehr.':
    'How long the targets take to respond on average. Targets with many requests count more.',
  'Momentanwert zum Zeitpunkt jeder Probe, nicht der Höchstwert dazwischen.': 'The value at the time of each sample, not the peak in between.',
  'Fehler, Abweisungen, Wiederholungen': 'Errors, denials, retries',
  'Abgewiesen heißt: von einer Regel gestoppt, etwa der Sperre auf Adressen. Wiederholt heißt: das erste Ziel antwortete nicht, HAProxy hat ein anderes versucht.':
    'Rejected means stopped by a rule, such as an address restriction. Retried means the first target did not respond and HAProxy tried another.',
  'Zugriffe je Stunde': 'Requests per hour',
  'Aus dem Access-Log, {from} bis {to}.': 'From the access log, {from} to {to}.',
  'Aus dem Access-Log.': 'From the access log.',
  'Das Log wird ausgewertet…': 'Analyzing the log…',
  'Keine Daten': 'No data',
  'Zugriffe': 'Requests',
  'Aus dem Access-Log von HAProxy.': 'From the HAProxy access log.',
  '{parsed} von {lines} gelesenen Zeilen ausgewertet, zuletzt {time}.': '{parsed} of {lines} lines read were analyzed, last at {time}.',
  'Aus dem Access-Log von HAProxy. Wird alle zwei Minuten neu ausgewertet, solange die Seite offen ist.': 'From the HAProxy access log. Analyzed again every two minutes while the page is open.',
  'Neu auswerten': 'Analyze again',
  'Es wurde kein HAProxy-Log gefunden. Strix schreibt das Log des HAProxy-Containers mit. Liegt dort nichts, hat HAProxy noch keine Anfrage protokolliert. Die Zahlen oben (aus HAProxys eigener Statistik) stimmen trotzdem.':
    'No HAProxy log was found. Strix records the log of the HAProxy container. If it is empty, HAProxy has not logged a request yet. The numbers above (from HAProxy’s own statistics) are still correct.',
  'Keine auswertbaren Zeilen': 'No lines to analyze',
  'Für diesen Dienst stand im gelesenen Fenster des Logs keine Anfrage.': 'The log window that was read contains no request for this service.',
  'Im gelesenen Fenster des Logs stand keine Anfrage, oder das Format ist keines, das sich lesen lässt.':
    'The log window that was read contains no request, or its format cannot be read.',
  'Es ist keine Länder-Tabelle hinterlegt.': 'No country table is installed.',
  'Aus {share} der Anfragen.':
    'From {share} of the requests.',
  '{count} Adresse im Fenster.': '{count} address in the window.',
  '{count} verschiedene im Fenster.': '{count} different ones in the window.',
  'Statuscodes': 'Status codes',
  'Der genaue Code, nicht die Klasse.': 'The exact code, not the class.',
  'Methoden': 'Methods',
  'Womit angefragt wurde.': 'How the requests were made.',
  'Ohne Abfrageteil, sonst wäre jede Suche ein eigener Pfad.': 'Without the query string, otherwise every search would be its own path.',
  'Dieser Dienst im Log': 'This service in the log',
  'Gezählt aus dem Log. Die Kurven oben zählt HAProxy selbst, deshalb können die Zahlen abweichen.':
    'Counted from the log. The charts above are counted by HAProxy itself, so the numbers can differ.',
  'Übertragen': 'Transferred',
  'Erfolgreich (2xx)': 'Successful (2xx)',
  'Weitergeleitet (3xx)': 'Redirected (3xx)',
  'Anfragefehler (4xx)': 'Client errors (4xx)',
  'Noch keine Messwerte': 'No measurements yet',
  'Die Zeitreihe wird jede Minute erfasst. Nach dem Start von Strix steht der erste Punkt nach zwei Runden: eine einzelne Probe ist ein Zählerstand, kein Zeitraum.':
    'The time series is collected every minute. After Strix starts, the first point appears after two rounds: a single sample is a counter reading, not a period.',
  'Anfragen der letzten Stunde, je Ziel.':
    'Requests in the last hour, per target.',
  'Anfragen der letzten {count} Stunden, je Ziel.':
    'Requests in the last {count} hours, per target.',

  // Zertifikate (`zertifikate/page.tsx`)
  'Die Zertifikate konnten nicht geladen werden.': 'The certificates could not be loaded.',
  'Ohne HAProxy gibt es hier nichts zu zeigen. Sein Zustand steht in der {overview}.':
    'Without HAProxy there is nothing to show here. The {overview} shows its state.',
  '{count} Zertifikat': '{count} certificate',
  '{count} Zertifikate': '{count} certificates',
  'Der Ordner für Zertifikate ist nicht eingerichtet. Strix legt ihn beim Start an, der Zustand steht in der {overview}. Solange das so ist, lässt sich kein Zertifikat ausstellen, und diese Liste bleibt leer.':
    'The certificate folder is not set up. Strix creates it at startup; its state is on the {overview}. Until then no certificate can be issued and this list stays empty.',
  'Noch kein Zertifikat': 'No certificate yet',
  'Abgedeckte Domains': 'Covered domains',
  'Benutzt von': 'Used by',
  'Von keinem Eintrag benutzt': 'Not used by any entry',

  // Logs (`logs/page.tsx`)
  'Die Vorgänge konnten nicht geladen werden.': 'The tasks could not be loaded.',
  'Was Strix an HAProxy geändert hat, jeder Vorgang mit seinen Schritten.':
    'What Strix changed in HAProxy, every task with its steps.',
  'Alle Vorgänge': 'All tasks',
  'Alle Status': 'All statuses',
  'Keine Vorgänge': 'No tasks',
  'Die Einträge enden auf einer früheren Seite.': 'The entries end on an earlier page.',
  'Keine weiteren Vorgänge': 'No more tasks',
  'Für diesen Filter gibt es keine Einträge.': 'There are no entries for this filter.',
  'Sobald ein Ziel angelegt, geändert oder entfernt wurde, steht der Vorgang hier.':
    'As soon as a target is created, changed, or removed, the task appears here.',
  'Details': 'Details',
  'Seite {page}': 'Page {page}',

  // Einstellungen (`einstellungen/page.tsx`)
  'Die Einstellungen konnten nicht geladen werden.': 'The settings could not be loaded.',
  'Zugangsdaten abgelegt. Wildcard-Zertifikate lassen sich ab jetzt ausstellen, auch für neue Domains derselben Zone.':
    'Credentials stored. Wildcard certificates can be issued from now on, including for new domains in the same zone.',
  'Gespeichert, aber die Angaben sind unvollständig. Bitte prüfen Sie sie noch einmal.':
    'Saved, but the details are incomplete. Please check them again.',
  '{provider}-Zugangsdaten entfernen?': 'Remove {provider} credentials?',
  'Die Zugangsdaten werden entfernt. Bestehende Zertifikate bleiben, lassen sich aber über diesen Anbieter nicht mehr erneuern.':
    'The credentials are removed. Existing certificates stay but can no longer be renewed through this provider.',
  'Die Zugangsdaten sind entfernt.': 'The credentials are removed.',
  'Einstellungen speichern': 'Save settings',
  'Ohne HAProxy gibt es hier nichts einzustellen. Sein Zustand steht in der {overview}.':
    'Without HAProxy there is nothing to configure here. The {overview} shows its state.',
  'Die globalen Einstellungen lassen sich hier nicht bearbeiten, weil die Konfiguration von Hand geändert wurde.':
    'The global settings cannot be edited here because the configuration was changed by hand.',

  'Einstellungen, die auf diesem Reverse-Proxy für alle Ziele gelten.':
    'Settings that apply to every target on this reverse proxy.',
  'Einstellung hinzufügen':
    'Add setting',
  'Für Fortgeschrittene: hier stehen Anweisungen für HAProxy. Strix prüft sie vor dem Übernehmen. Ist etwas falsch, ändert sich nichts.':
    'For advanced users: these are instructions for HAProxy. Strix checks them before applying. If something is wrong, nothing changes.',
  'Länder und Ratenbegrenzung gelten noch nicht für {addresses}. Diese Ausnahme endet mit dem nächsten Speichern.':
    'Countries and rate limiting do not yet apply to {addresses}. This exception ends the next time you save.',
  'Globale Einstellungen, Zugriffsschutz und Schutzregeln':
    'Global settings, access protection and shield rules',
  'DNS-Zugangsdaten für Wildcards': 'DNS credentials for wildcards',
  'Für Wildcards und in internen Installationen beweist Strix über einen DNS-Eintrag, dass die Domain Ihnen gehört. Dafür braucht es diesen Zugang, auch bei jeder Erneuerung. Anzeigen lässt er sich danach nicht mehr.':
    'For wildcards and in internal installations Strix proves through a DNS record that you own the domain. It needs this access for that, also for every renewal. It cannot be shown again afterwards.',
  'Keine Zugangsdaten hinterlegt.': 'No credentials stored.',
  'Token hinterlegt': 'Token stored',
  'Zugangsdaten hinterlegt': 'Credentials stored',
  'Wartezeit nach dem DNS-Eintrag': 'Wait after the DNS record',
  'So lange wartet Strix nach dem Setzen des DNS-Eintrags, bevor er geprüft wird. Gilt für RFC 2136 und Infoblox. Erhöhen Sie den Wert, wenn weitere Nameserver die Zone erst nachladen.':
    'How long Strix waits after setting the DNS record before it is checked. Applies to RFC 2136 and Infoblox. Raise the value if further name servers load the zone later.',
  '{min} bis {max} Sekunden': '{min} to {max} seconds',
  'Gespeichert. Die Wartezeit gilt für Zertifikate, die ab jetzt ausgestellt werden.':
    'Saved. The wait applies to certificates issued from now on.',
  'Token beim Anbieter anlegen': 'Create a token at the provider',

  // API (`api/page.tsx`)
  'Einträge, gefiltert über ?scope= ?domain=': 'entries, filtered by ?scope= ?domain=',
  'anlegen → { runId }': 'create → { runId }',
  'ein Eintrag, mit editable / removable / health': 'one entry, with editable / removable / health',
  'ändern, was fehlt, bleibt → { runId }': 'change, omitted fields stay → { runId }',
  'entfernen → { runId }': 'remove → { runId }',
  'TCP-Weiterleitungen; mit ?port= stattdessen: ist der Port frei': 'TCP forwards; with ?port= instead: whether the port is free',
  'eine Weiterleitung, mit editable / removable': 'one forward, with editable / removable',
  'Historie, gefiltert über ?serviceId= ?mine=true': 'history, filtered by ?serviceId= ?mine=true',
  'Stand des Vorgangs: status, phase, steps': 'state of the task: status, phase, steps',
  'Gruppe anlegen → { runs }': 'create group → { runs }',
  'Gruppe entfernen, nur wenn sie leer ist': 'remove group, only if it is empty',
  'ausgestellte Zertifikate, samt „benutzt von“':
    'issued certificates, including “used by”',
  'Die Schlüssel konnten nicht geladen werden.': 'The keys could not be loaded.',
  'Nennen Sie in lockedDomains, welche Domains gesperrt werden. Bisher ist dieses Ziel offen.':
    'Name the domains to lock in lockedDomains. So far, this target is open.',
  '{header} braucht 1 bis 200 druckbare ASCII-Zeichen ohne Leerzeichen.': '{header} needs 1 to 200 printable ASCII characters without spaces.',
  'Diese Kennung gehört schon zu einem anderen Aufruf. Nehmen Sie für jeden Vorgang eine neue.':
    'This key already belongs to a different request. Use a new one for every operation.',
  'Strix wurde bei diesem Aufruf unterbrochen. Ob der Vorgang begonnen hat, steht unter GET /runs?mine=true. Danach mit einer neuen Kennung wiederholen.':
    'Strix was interrupted during this request. GET /runs?mine=true shows whether the operation started. Then repeat it with a new key.',
  'Hier ist keine Zone dafür angebunden, es wurde nichts angelegt. Die Domain muss schon auf diesen Server zeigen.':
    'No zone is connected for it here, nothing was created. The domain must already point to this server.',
  'Recht und Adressen gelten ab dem nächsten Aufruf.': 'Permission and addresses apply from the next request.',
  'Recht und Adressen': 'Permission and addresses',
  'Recht': 'Permission',
  'Nur lesen': 'Read only',
  'Alles': 'Everything',
  'Liest alles, was die API ausgibt. Ändert nichts.': 'Reads everything the API returns. Changes nothing.',
  'Ziele, TCP, Gruppen, Zertifikate und ihre Läufe, lesen und ändern.': 'Targets, TCP, groups, certificates and their runs, reading and changing.',
  'Auch Einstellungen, Updates, Sicherung und Protokoll.': 'Settings, updates, backups and the audit log as well.',
  'Dieser API-Key darf nur lesen.': 'This API key may only read.',
  'Dieser API-Key gilt nur für Ziele, TCP, Gruppen, Zertifikate und ihre Läufe.': 'This API key is only valid for targets, TCP, groups, certificates and their runs.',
  'Das Recht dieses API-Keys kennt diese Fassung von Strix nicht.': 'This release of Strix does not know the permission of this API key.',
  'Dieses Recht gibt es nicht. Möglich sind {levels}.': 'This permission does not exist. Possible values: {levels}.',
  'Schlüssel zurückziehen': 'Revoke key',
  '„{name}“ gilt danach sofort nicht mehr. Ein Dienst, der ihn benutzt, bekommt ab dem nächsten Aufruf 401. Das betrifft auch Skripte, die gerade laufen. Der Eintrag bleibt bestehen, damit das Aktivitätsprotokoll auflösbar bleibt.':
    '“{name}” stops working immediately. A service that uses it gets 401 from the next request on. This also affects scripts that are running right now. The entry is kept so the audit log stays resolvable.',
  'Zurückziehen': 'Revoke',
  'Zurückziehen fehlgeschlagen': 'Revoke failed',
  'Der Schlüssel konnte nicht zurückgezogen werden.': 'The key could not be revoked.',
  '„{name}“ gilt nicht mehr.': '“{name}” is no longer valid.',
  'API-Key anlegen': 'Create API key',
  'Zugang': 'Access',
  'Die Basis-URL ist die Adresse, unter der Strix erreichbar ist. Der Parameter {param} ist überall optional: ohne ihn gilt dieser Server.':
    'The base URL is the address where Strix is reachable. The parameter {param} is optional everywhere: without it, this server applies.',
  'Basis-URL': 'Base URL',
  'Jeder Endpunkt der Tabelle unten hängt daran. Kein CSRF-Token: der schützt einen Browser mit Cookie, und hier gibt es weder das eine noch das andere.':
    'Every endpoint in the table below is appended to it. No CSRF token: that protects a browser with a cookie, and here there is neither.',
  'Kopfzeile': 'Header',
  'Ersatzweise {header}, falls ein Proxy dazwischen den Authorization-Header für sich beansprucht.':
    'Alternatively {header}, in case a proxy in between claims the Authorization header for itself.',
  'API-Keys': 'API keys',
  'Noch kein Key': 'No key yet',
  'Solange keiner existiert, erreicht kein anderer Dienst die Reverse-Proxy-API. Ein Deploy-Skript braucht einen, um Ziele anzulegen.':
    'Until one exists, no other service can reach the reverse proxy API. A deploy script needs one to create targets.',
  'Key': 'Key',
  'Adressen': 'Addresses',
  'von überall': 'from anywhere',
  'Zuletzt benutzt': 'Last used',
  'Endpunkte': 'Endpoints',
  'Schreibende Aufrufe antworten mit einer Lauf-ID, nicht mit dem Ergebnis: DNS, Zertifikat und Reload dauern Minuten. Der Aufrufer pollt {path}, bis {status} nicht mehr {running} ist.':
    'Write requests respond with a run ID, not with the result: DNS, certificate, and reload take minutes. The caller polls {path} until {status} is no longer {running}.',
  'Methode': 'Method',
  'Pfad': 'Path',
  'Was er tut': 'What it does',
  'Steht so im Aktivitätsprotokoll und in der Liste der Vorgänge oben. Der Name des Dienstes, nicht der des Menschen.':
    'Appears like this in the audit log and in the list of tasks at the top. The name of the service, not of the person.',
  'deploy-skript': 'deploy-script',
  'Optional: wofür wird er benutzt?': 'Optional: what is it used for?',
  'Recht und Adressen für „{name}“': 'Permission and addresses for “{name}”',
  'Wirkt sofort. Der Key bleibt derselbe.':
    'Takes effect immediately. The key stays the same.',
  'Key für „{name}“': 'Key for “{name}”',
  'Zur Sicherheit: Dieser Key darf danach alles.': 'For security: this key can then do everything.',
  'Jetzt kopieren. Gespeichert wird nur ein Hash. Nach dem Schließen ist der Klartext weg, und es bleibt nur, einen neuen Key auszustellen.':
    'Copy it now. Only a hash is stored. After closing, the plain text is gone, and the only option is to issue a new key.',
  'Im aufrufenden Dienst als {header} mitschicken.': 'Send it from the calling service as {header}.',
  'Kopiert, schließen': 'Copied, close',

  // Import (`import/page.tsx`)
  'Übernehmbar': 'Importable',
  'Konflikt': 'Conflict',
  'Hier nicht möglich': 'Not possible here',
  'Nicht übernehmbar': 'Not importable',
  'Die Datei ist größer als {size} MB.': 'The file is larger than {size} MB.',
  'Die Vorschau ließ sich nicht berechnen.': 'The preview could not be computed.',
  'Ein Eintrag wird in der Gruppe „{scope}“ angelegt, die dafür neu entsteht.':
    'One entry will be created in the group “{scope}”, which is created for it.',
  '{count} Einträge werden nacheinander in der Gruppe „{scope}“ angelegt, die dafür neu entsteht.':
    '{count} entries will be created one after another in the group “{scope}”, which is created for them.',
  'Ein Eintrag wird in der Gruppe „{scope}“ angelegt.': 'One entry will be created in the group “{scope}”.',
  'Eines davon entfällt auf {domain}.': 'One of them is for {domain}.',
  'Mit der Auswahl wird höchstens ein Zertifikat beantragt.': 'With this selection, at most one certificate is requested.',
  'Beantragt wird höchstens ein Zertifikat, das kann einige Minuten dauern.': 'At most one certificate is requested, which can take a few minutes.',
  'Vorschau fehlgeschlagen': 'Preview failed',
  '{count} Einträge werden nacheinander in der Gruppe „{scope}“ angelegt.':
    '{count} entries will be created one after another in the group “{scope}”.',
  'Jeder geht durch dieselbe Prüfung wie im Dialog und lädt HAProxy einzeln neu.':
    'Each goes through the same check as in the dialog and reloads HAProxy on its own.',
  'Beantragt werden bis zu {count} Zertifikate, jedes kann einige Minuten dauern.':
    'Up to {count} certificates will be requested, each can take a few minutes.',
  'Zertifikate werden keine beantragt.': 'No certificates will be requested.',
  'Importieren': 'Import',
  'Der Import ließ sich nicht starten.': 'The import could not be started.',
  'Import nicht gestartet': 'Import not started',
  'Ziele aus einem bestehenden HAProxy übernehmen.':
    'Take over targets from an existing HAProxy.',
  'Eine haproxy.cfg als Text, höchstens 1 MB. Sie wird nur gelesen und nirgends gespeichert. Übernommen wird erst, was Sie in der Vorschau auswählen und importieren.':
    'A haproxy.cfg as text, at most 1 MB. It is only read and stored nowhere. Only what you select in the preview and import is taken over.',
  'Oder den Text einfügen': 'Or paste the text',
  'Vorschau berechnen': 'Compute preview',
  'Der Text hat sich geändert. Die Vorschau gilt noch für den vorigen.': 'The text has changed. The preview still belongs to the previous one.',
  'Übernommen werden Domains, Ziele und TCP-Ports, soweit sie sich in Strix genauso verhalten wie bisher. Verschlüsselung und Grundeinstellungen bringt Strix selbst mit.':
    'Domains, targets and TCP ports are taken over as long as they behave in Strix exactly as before. Strix brings its own encryption and base settings.',
  'Zertifikate lassen sich gerade nicht ausstellen, deshalb ist kein Eintrag mit Domain übernehmbar. Der Zustand steht in der {overview}.':
    'Certificates cannot be issued right now, so no entry with a domain can be taken over. The state is on the {overview}.',
  'Bestehende Zertifikate werden nicht übernommen, sondern neu ausgestellt: jeder Eintrag mit Domain bekommt sein Zertifikat wie beim Anlegen im Dialog.':
    'Existing certificates are not taken over but issued again: every entry with a domain gets its certificate as when it is created in the dialog.',
  'Diese Installation ist intern, jedes Zertifikat geht über Ihren DNS-Anbieter.':
    'This installation is internal, every certificate goes through your DNS provider.',
  'Die Domains müssen schon auf diesen Server zeigen, sonst scheitert der Antrag. Wildcards gehen über Ihren DNS-Anbieter. DNS-Einträge legt der Import nicht an.':
    'The domains must already point to this server, otherwise the request fails. Wildcards go through your DNS provider. The import does not create DNS records.',
  'Mit der Auswahl werden bis zu {count} Zertifikate beantragt.': 'With this selection, up to {count} certificates will be requested.',
  '{count} davon entfallen auf {domain}.': '{count} of them are for {domain}.',
  "Das ist mehr, als Let's Encrypt annimmt. Importieren Sie in Etappen.": "That is more than Let's Encrypt accepts. Import in stages.",
  "Das ist mehr als die Hälfte dessen, was Let's Encrypt in einer Woche annimmt.":
    "That is more than half of what Let's Encrypt accepts in a week.",
  "Let's Encrypt stellt je registrierter Domain höchstens {certs} Zertifikate in 7 Tagen aus, nimmt je Konto höchstens {orders} neue Bestellungen in 3 Stunden an und lässt je Name {failures} gescheiterte Prüfungen in einer Stunde zu (Stand August 2026). Deckt ein vorhandenes Zertifikat einen Eintrag schon ab, wird für ihn keins beantragt.":
    "Let's Encrypt issues at most {certs} certificates per registered domain in 7 days, accepts at most {orders} new orders per account in 3 hours, and allows {failures} failed validations per name in one hour (as of August 2026). If an existing certificate already covers an entry, none is requested for it.",
  'Ziel-Gruppe': 'Target group',
  'Neue Gruppe': 'New group',
  'Name der neuen Gruppe': 'Name of the new group',
  'Zugang zum DNS-Anbieter':
    'Access to the DNS provider',
  'Mehrere DNS-Anbieter sind eingerichtet. Wählen Sie den, bei dem die importierten Domains liegen.':
    'Several DNS providers are set up. Select the one that hosts the imported domains.',
  'Vorschau': 'Preview',
  '{ready} von {total} übernehmbar': '{ready} of {total} importable',
  'Die Kennung vergibt der Server beim Anlegen': 'The server assigns the identifier on creation',
  'In dem Text stehen keine Domains und keine TCP-Ports, die Strix übernehmen könnte.':
    'The text contains no domains or TCP ports that Strix could take over.',
  'Alle übernehmbaren': 'All importable',
  'Alle übernehmbaren auswählen': 'Select all importable',
  'Art': 'Kind',
  'Domains bzw. Port': 'Domains or port',
  'Zusätze': 'Extras',
  'Einen Eintrag importieren': 'Import one entry',
  '{count} Einträge importieren': 'Import {count} entries',
  'Erst die Vorschau für den geänderten Text berechnen.': 'First compute the preview for the changed text.',
  'Schon importiert. Vor dem nächsten Import die Vorschau neu berechnen.':
    'Already imported. Compute the preview again before the next import.',
  'Nicht übernommen ({count})': 'Not taken over ({count})',
  'Zeile': 'Line',
  'Inhalt': 'Content',
  'Grund': 'Reason',
  '{name} übernehmen': 'Import {name}',
  'Kennung {id}': 'Identifier {id}',
  'Zeile {line}, {source}': 'Line {line}, {source}',
  // Zertifikate: hochladen, eigener ACME-Server, eigener DNS-Server
  "Das Zertifikat ließ sich nicht hochladen.": "The certificate could not be uploaded.",
  "Das Zertifikat für {domains} ist ersetzt. HAProxy ist neu geladen.": "The certificate for {domains} is replaced. HAProxy is reloaded.",
  "Das Zertifikat für {domains} ist hochgeladen. HAProxy ist neu geladen.": "The certificate for {domains} is uploaded. HAProxy is reloaded.",
  "Zertifikat entfernen?": "Remove certificate?",
  "Die Datei {file} wird entfernt und HAProxy neu geladen. Für {domains} liefert HAProxy danach ein anderes passendes Zertifikat oder den Platzhalter.": "The file {file} is removed and HAProxy reloaded. For {domains}, HAProxy then serves another matching certificate or the placeholder.",
  "Das Zertifikat {file} ist entfernt.": "The certificate {file} is removed.",
  "Das Zertifikat ließ sich nicht entfernen.": "The certificate could not be removed.",
  // Zertifizierungsstellen für die Prüfung der Ziele (CertificateAuthoritiesPanel, CertificateAuthorityDialog)
  'Zertifizierungsstellen': 'Certificate authorities',
  'Die Zertifizierungsstellen konnten nicht geladen werden.': 'The certificate authorities could not be loaded.',
  'Die Zertifizierungsstelle ließ sich nicht hinterlegen.': 'The certificate authority could not be added.',
  'Die Zertifizierungsstelle {name} ist hinterlegt. Sie lässt sich jetzt an einem Ziel auswählen.':
    'The certificate authority {name} is added. You can now pick it on a target.',
  'Die Zertifizierungsstelle {name} ist ersetzt. HAProxy ist neu geladen.': 'The certificate authority {name} is replaced. HAProxy is reloaded.',
  'Die Zertifizierungsstelle {name} ist ersetzt.': 'The certificate authority {name} is replaced.',
  'Zertifizierungsstelle entfernen?': 'Remove certificate authority?',
  'Die Datei von {name} wird entfernt. Danach lässt sie sich an keinem Ziel mehr auswählen.':
    'The file of {name} is removed. After that it can no longer be picked on any target.',
  'Die Zertifizierungsstelle {name} ist entfernt.': 'The certificate authority {name} is removed.',
  'Die Zertifizierungsstelle ließ sich nicht entfernen.': 'The certificate authority could not be removed.',
  'Für Ziele, die HTTPS sprechen und deren Zertifikat aus einer eigenen CA kommt. Hinterlegen Sie hier das Zertifikat der CA und wählen Sie sie am Ziel unter „HTTPS, Zertifikat prüfen“ aus. HAProxy nimmt das Zertifikat des Ziels dann nur an, wenn diese Stelle es ausgestellt hat und es für die aufgerufene Domain gilt oder für den Namen, der am Ziel unter „Name im Zertifikat“ steht.':
    'For targets that speak HTTPS and whose certificate comes from your own CA. Add the CA certificate here and pick it on the target under "HTTPS, verify certificate". HAProxy then accepts the target certificate only if this authority issued it and it is valid for the requested domain or for the name set on the target under "Name in the certificate".',
  '{count} Stelle': '{count} authority',
  '{count} Stellen': '{count} authorities',
  'Hinterlegen': 'Add',
  'Keine Zertifizierungsstelle hinterlegt': 'No certificate authority added',
  'Gebraucht wird sie für Ziele, deren Zertifikat aus einer eigenen CA kommt.': 'It is needed for targets whose certificate comes from your own CA.',
  'Zertifikate der Stelle': 'Certificates of the authority',
  '(ausgestellt von {issuer})': '(issued by {issuer})',
  'Fingerabdruck SHA-256': 'SHA-256 fingerprint',
  'Die Datei ist größer als 300 KB. Eine Zertifizierungsstelle mit Zwischenstellen ist kleiner.':
    'The file is larger than 300 KB. A certificate authority with intermediates is smaller.',
  'Bitte geben Sie der Zertifizierungsstelle einen Namen.': 'Please give the certificate authority a name.',
  'Bitte fügen Sie das Zertifikat der Zertifizierungsstelle ein.': 'Please paste the certificate of the certificate authority.',
  'Zertifizierungsstelle ersetzen': 'Replace certificate authority',
  'HAProxy lädt danach neu. Ziele, deren Zertifikat die neue Datei nicht bestätigt, sind dann nicht mehr erreichbar (503): {list}.':
    'HAProxy reloads afterwards. Targets whose certificate the new file does not confirm are then no longer reachable (503): {list}.',
  'Unter diesem Namen wählen Sie die Stelle am Ziel aus. Kleinbuchstaben, Ziffern und Bindestriche, höchstens 40 Zeichen. Danach lässt er sich nicht ändern.':
    'You select the authority at the target by this name. Lowercase letters, digits and hyphens, up to 40 characters. It cannot be changed later.',
  'Zertifikat der Zertifizierungsstelle (PEM)': 'Certificate of the certificate authority (PEM)',
  'Das Zertifikat der Stelle, die die Zertifikate Ihrer Ziele ausstellt. Stellt eine Zwischenstelle aus, fügen Sie Root und Zwischenstelle hintereinander ein. Kein privater Schlüssel: der gehört nicht auf diesen Server. Ein selbst signiertes Zertifikat eines Ziels geht auch, dann nimmt HAProxy genau dieses an.':
    'The certificate of the authority that issues the certificates of your targets. If an intermediate issues them, paste root and intermediate one after the other. No private key: it does not belong on this server. A self-signed certificate of a target works too, HAProxy then accepts exactly that one.',
  // Ausgestellte Zertifikate löschen, die niemand hält
  'Strix vergisst den Antrag für {domains}. Ein Zertifikat gibt es dafür nicht, HAProxy bleibt unverändert.':
    'Strix forgets the request for {domains}. There is no certificate for it, HAProxy stays unchanged.',
  'Strix entfernt das Zertifikat für {domains} samt Schlüssel. HAProxy benutzt es nicht und bleibt unverändert.':
    'Strix removes the certificate for {domains} including its key. HAProxy does not use it and stays unchanged.',
  'Strix entfernt das Zertifikat für {domains} samt Schlüssel und erneuert es nicht mehr. HAProxy wird neu geladen.':
    'Strix removes the certificate for {domains} including its key and no longer renews it. HAProxy is reloaded.',
  "Antrag entfernen?": "Remove request?",
  "Das Zertifikat für {domain} ist entfernt. HAProxy ist neu geladen.": "The certificate for {domain} is removed. HAProxy is reloaded.",
  "Das Zertifikat für {domain} ist entfernt.": "The certificate for {domain} is removed.",
  "Unbenutzte Zertifikate entfernen?": "Remove unused certificates?",
  'Strix entfernt {count} Zertifikat samt Schlüssel: {list}. HAProxy wird dafür neu geladen.':
    'Strix removes {count} certificate including its key: {list}. HAProxy is reloaded for it.',
  'Strix entfernt {count} Zertifikate samt Schlüssel: {list}. HAProxy wird dafür neu geladen.':
    'Strix removes {count} certificates including their keys: {list}. HAProxy is reloaded for it.',
  "Alle entfernen": "Remove all",
  "{count} Zertifikat ist entfernt.": "{count} certificate is removed.",
  "{count} Zertifikate sind entfernt.": "{count} certificates are removed.",
  "Nicht entfernt: {list}. {reason}": "Not removed: {list}. {reason}",
  "Es deckt noch Domains dieser Ziele ab: {list}. Deshalb bleibt es stehen. Entfernen lässt es sich, wenn kein Ziel mehr darunter liegt.": "It still covers domains of these targets: {list}. That is why it stays. It can be removed once no target lies beneath it.",
  "Unbenutzte entfernen ({count})": "Remove unused ({count})",
  "Abgelaufen am {date}": "Expired on {date}",
  "Läuft am {date} ab": "Expires on {date}",
  "Hochladen": "Upload",
  "Diese Installation stellt keine Zertifikate selbst aus. Ein neues Ziel braucht ein hochgeladenes Zertifikat, das seine Domains abdeckt. Umstellen lässt sich das unter {general}.": "This installation does not issue certificates itself. A new target needs an uploaded certificate that covers its domains. You can change this under {general}.",
  'Zertifikate entstehen mit ihrem Ziel und erneuern sich selbst. Eins, das kein Ziel mehr braucht, entfernen Sie in seiner Zeile. Eigene Zertifikate laden Sie hier hoch.':
    'Certificates are created with their target and renew themselves. Remove one that no target needs any more in its row. Upload your own certificates here.',
  "Erneuert niemand von selbst. Strix erinnert vor dem Ablauf.": "Nobody renews these automatically. Strix reminds you before they expire.",
  "Kein hochgeladenes Zertifikat": "No uploaded certificate",
  "Ein eigenes Zertifikat laden Sie mit dem Knopf oben hoch: PEM mit Kette und den privaten Schlüssel.": "Upload your own certificate with the button above: PEM with chain and the private key.",
  "Ausgestellt von": "Issued by",
  "Gültig bis": "Valid until",
  "Ersetzen": "Replace",
  "Die Datei ist größer als 100 KB. Ein Zertifikat mit Kette ist kleiner.": "The file is larger than 100 KB. A certificate with chain is smaller.",
  "Bitte fügen Sie das Zertifikat ein.": "Please paste the certificate.",
  "Zertifikat ersetzen": "Replace certificate",
  "Es muss {domains} abdecken.": "It must cover {domains}.",
  "Bisher abgedeckt: {domains}. Das neue muss abdecken, was Ziele brauchen.": "Covered so far: {domains}. The new one must cover what targets need.",
  "Zertifikat mit Kette (PEM)": "Certificate with chain (PEM)",
  "Zuerst das Zertifikat der Domain, danach die Zwischenzertifikate. Eine fertige PEM-Datei für HAProxy mit dem Schlüssel darin geht auch, dann bleibt das Feld darunter leer.": "First the certificate of the domain, then the intermediate certificates. A complete PEM file for HAProxy with the key inside works too; then leave the field below empty.",
  "Aus Datei laden": "Load from file",
  "Privater Schlüssel (PEM)": "Private key (PEM)",
  "Unverschlüsselt, HAProxy fragt beim Laden nach keinem Passwort. Er geht direkt in die Datei auf dem Server und wird in Strix nicht gespeichert.": "Unencrypted, HAProxy asks for no password when loading. It goes straight into the file on the server and is not stored in Strix.",

  // Grundkonfiguration (`components/reverse-proxy/BaseConfigPanel.tsx`)
  '{count} Einstellung wird angepasst. Klappt etwas nicht, bleibt der bisherige Stand.':
    '{count} setting will be changed. If anything fails, the previous state stays.',
  '{count} Einstellungen werden angepasst. Klappt etwas nicht, bleibt der bisherige Stand.':
    '{count} settings will be changed. If anything fails, the previous state stays.',
  'Übernehmen': 'Apply',
  'Übernehmen fehlgeschlagen': 'Apply failed',
  'Grundkonfiguration': 'Base configuration',
  'Übernommen, geprüft und HAProxy neu geladen.': 'Applied, checked and HAProxy reloaded.',
  'Diese Teile fehlen in Ihrer Konfiguration und werden nicht verglichen: {sections}.':
    'These parts are missing from your configuration and are not compared: {sections}.',
  'Nur hier, bleibt stehen': 'Only here, stays',
  'Erneut beantragen': 'Request again',
  'Nie ausgestellt': 'Never issued',
  'Nicht ausgerollt': 'Not deployed',
  'Dieser Antrag ist nie durchgekommen, es gibt kein Zertifikat. Der Grund steht unter Logs beim gescheiterten Lauf.':
    'This request never went through, there is no certificate. The reason is under Logs in the failed run.',
  'Ausgestellt, aber HAProxy benutzt es noch nicht. Das nächste Ziel, das es braucht, bekommt es.':
    'Issued, but HAProxy does not use it yet. The next target that needs it gets it.',
  'Die Ziele, denen HAProxy dieses Zertifikat ausliefert. Hat eine Domain ein eigenes Zertifikat, bekommt sie das, auch wenn eine Wildcard sie ebenfalls abdeckt.':
    'The targets HAProxy serves this certificate to. A domain with its own certificate gets that one, even if a wildcard covers it as well.',
  'Der Antrag ließ sich nicht starten.': 'The request could not be started.',
  '10 Sekunden':
    '10 seconds',
  '1 Minute':
    '1 minute',
  '10 Minuten':
    '10 minutes',
  'Dieser Schutz wurde von Hand geändert. Er wirkt weiter, lässt sich hier aber nicht bearbeiten.':
    'This protection was changed by hand. It still works but cannot be edited here.',
  'Gesperrte Adressen':
    'Blocked addresses',
  'IPs oder Netze, die kein Ziel erreichen.':
    'IPs or networks that reach no target.',
  'Gesperrte Länder':
    'Blocked countries',
  'Besucher aus diesen Ländern bekommen 403.':
    'Visitors from these countries get 403.',
  'Kein Land gesperrt.':
    'No country blocked.',
  'Land hinzufügen':
    'Add country',
  'Land suchen':
    'Search country',
  'Ratenbegrenzung':
    'Rate limit',
  'Zu viele Anfragen von einer Adresse bekommen 429.':
    'Too many requests from one address get 429.',
  'Anfragen je Adresse':
    'Requests per address',
  '{min} bis {max}':
    '{min} to {max}',
  'Zeitraum':
    'Period',
  'Eine Seite lädt beim ersten Aufruf oft hundert Dateien und mehr, und mehrere Menschen hinter einem Anschluss teilen sich eine Adresse.':
    'A page often loads a hundred files or more on first visit, and several people behind one connection share an address.',
  'Gilt für alle Websites. Ihre Adresse ist {ip} ({country}), sich selbst können Sie nicht aussperren.':
    'Applies to every website. Your address is {ip} ({country}); you cannot lock yourself out.',
  'Gilt für alle Websites. Ihre Adresse ist {ip}, sich selbst können Sie nicht aussperren.':
    'Applies to every website. Your address is {ip}; you cannot lock yourself out.',
  'Gilt für alle Websites. Sich selbst können Sie nicht aussperren.':
    'Applies to every website. You cannot lock yourself out.',
  '{country} entfernen': 'Remove {country}',
  'Gesperrte Länder ({count})': 'Blocked countries ({count})',
  'DNS-Zugangsdaten': 'DNS credentials',
  'Änderungen speichern': 'Save changes',
  'Ungespeicherte Änderungen': 'Unsaved changes',
  'Wird übernommen': 'Applying',
  'Verglichen wird gegen die Adresse, die bei Strix ankommt. Steht sie nicht auf der Liste, antwortet der Aufruf mit 403 und nennt sie.': 'The check uses the address that reaches Strix. If it is not on the list, the request gets 403 and names the address.',
  'Domains und Ziele stehen mit in der Zeile, damit auch ein entferntes Ziel noch lesbar ist.': 'Domains and targets are part of the row, so a removed target stays readable.',
  'Gelesen wird direkt aus der HAProxy-Konfiguration, nicht aus einer Kopie.': 'Read directly from the HAProxy configuration, not from a copy.',
  'Die Auswertung nimmt die häufigsten Adressen, nicht alle.': 'The analysis uses the most frequent addresses, not all of them.',
  'Gezählt aus den Zeilen im gelesenen Fenster des Logs.': 'Counted from the lines in the window of the log that was read.',
  'Ein Klick auf eine Zeile öffnet die Auswertung dieses Dienstes.': 'A click on a row opens the analysis of that service.',
  'Die Grenze gilt auch für diese Oberfläche.': 'The limit applies to this interface as well.',

  // Einzelheiten der Statistik
  'aus {count} Ländern': 'from {count} countries',
  'aus {count} Land': 'from {count} country',
  '{share} erfolgreich': '{share} successful',
  '{count} in {days} Tagen fällig': '{count} due in {days} days',
  'in {count} Gruppen': 'in {count} groups',
  'in {count} Gruppe': 'in {count} group',
  'Serverfehler': 'Server error',
  'Anfragefehler': 'Client error',
  'Die neuesten {shown} von {total} Anfragen.': 'The latest {shown} of {total} requests.',
  'Das Log reicht nur bis {time} zurück.': 'The log only goes back to {time}.',
  'Aus dem Log. Die Zeitreihe zählt HAProxy selbst, einzelne Anfragen können abweichen.':
    'From the log. HAProxy counts the time series itself, individual requests may differ.',
  'Zugriffe je Minute': 'Requests per minute',
  'Klicken hält fest, dann eine Zeile wählen': 'Click to pin, then choose a row',
  'Rechenzentrum': 'Data center',
  'Ausgang des Tor-Netzes': 'Exit of the Tor network',
  'Netz eines bekannten VPN-Anbieters': 'Network of a known VPN provider',
  'Ein Server oder Cloud-Dienst, kein privater Anschluss': 'A server or cloud service, not a private connection',
  'Land und Betreiber unbekannt': 'Country and operator unknown',
  'Land unbekannt': 'Country unknown',
  'Betreiber unbekannt': 'Operator unknown',
  'Alle anzeigen': 'Show all',
  'Keine Antwort': 'No response',
  'Diesen Filter gibt es nicht.': 'There is no such filter.',
  'Letzte Anfragen': 'Latest requests',
  'Einzelheiten zu den Zugriffen': 'Access details',
  'Eine Ebene zurück': 'Back one level',
  'Alle Zugriffe': 'All requests',
  '{from} bis {to}': '{from} to {to}',
  'Aus dem Access-Log': 'From the access log',
  'Eingrenzung': 'Selection',
  'Keine Zugriffe': 'No requests',
  'Im gelesenen Teil des Logs steht dazu keine Anfrage.': 'The part of the log that was read has no matching request.',
  'Aus der letzten Zeile des Logs.': 'From the last line of the log.',
  'Aus den letzten {count} Zeilen des Logs.': 'From the last {count} lines of the log.',
  'Ohne Land': 'No country',
  'Fehler (4xx und 5xx)': 'Errors (4xx and 5xx)',
  'Ø Dauer': 'Avg. duration',
  '{count} weitere anzeigen': 'Show {count} more',
  'Einzelheiten zu {name}': 'Details for {name}',
  'Angenommen': 'Accepted',
  'Erfolgreich, ohne Inhalt': 'Successful, no content',
  'Teil einer Datei': 'Partial file',
  'Dauerhaft umgezogen': 'Moved permanently',
  'Weitergeleitet': 'Redirected',
  'Unverändert': 'Not modified',
  'Vom Besucher abgebrochen': 'Aborted by the visitor',
  '{count} Fehler': '{count} errors',

  // Karten der Ziele
  '{code}, der Pfad geht mit': '{code}, the path is kept',
  '{code}, ohne den Pfad': '{code}, without the path',
  'Gilt für alle Ziele, eingestellt unter Schutzregeln': 'Applies to all targets, set under Protection rules',
  'Ein Pfad': 'One path',
  '{count} Pfade': '{count} paths',
  'Seite öffnen': 'Open site',
  'Sperre lösen': 'Remove lock',
  'HAProxy prüft dieses Ziel nicht, oder sein Zustand ist nicht bekannt.': 'HAProxy does not check this target, or its state is unknown.',
  'Aktionen für {name}': 'Actions for {name}',
  'Womit andere Dienste und KI-Assistenten Ziele verwalten.': 'How other services and AI assistants manage targets.',

  // Liste „Ziele“ und das Fenster „Offene Verbindungen“
  'Nach Domain': 'By domain',
  'Meiste Anfragen': 'Most requests',
  'Langsamste zuerst': 'Slowest first',
  'Meiste Fehler': 'Most errors',
  'Nach Domain, Z bis A': 'By domain, Z to A',
  'Wenigste Anfragen': 'Fewest requests',
  'Schnellste zuerst': 'Fastest first',
  'Wenigste Fehler': 'Fewest errors',
  'Gesperrte getrennt': 'Locked ones separate',
  'Nach Gruppe getrennt': 'Separated by group',
  'Nicht getrennt': 'Not separated',
  '„{id}“ gibt es nicht mehr.': '“{id}” no longer exists.',
  'Erst die Ziele darin entfernen': 'Remove the targets in it first',
  'Von Hand angelegt, deshalb hier nicht zu entfernen': 'Created by hand, so it cannot be removed here',
  'Ansicht': 'View',
  'Liste': 'List',
  'Karten': 'Cards',
  'Kein Ziel ist gestört': 'No target has problems',
  'Alles, was HAProxy prüft, antwortet.': 'Everything HAProxy checks is responding.',
  'Kein Ziel passt zu dieser Auswahl.': 'No target matches this selection.',
  'Alle Ziele zeigen': 'Show all targets',
  'In dieser Gruppe ist noch kein Ziel': 'No target in this group yet',
  'Wer ist verbunden?': 'Who is connected?',
  'Die offenen Verbindungen konnten nicht geladen werden.': 'The open connections could not be loaded.',
  'Offen, gerade ohne Anfrage': 'Open, no request right now',
  '{name} seit {duration}': '{name} for {duration}',
  'Ein Browser lässt seine Verbindung nach dem Laden einer Seite noch offen, um beim nächsten Klick schneller zu sein. Solche Verbindungen zählen mit, auch wenn gerade nichts darüber läuft.': 'A browser keeps its connection open after loading a page so the next click is faster. Such connections count too, even if nothing is running over them right now.',
  'Stand {time}': 'As of {time}',
  'Gerade ist niemand verbunden': 'Nobody is connected right now',
  'Neue Verbindungen erscheinen hier von selbst.': 'New connections appear here by themselves.',
  'Verbindungen': 'Connections',
  'Davon aktiv': 'Active now',
  'Gruppe: {name}': 'Group: {name}',
  'Unter welchen Adressen das Ziel erreichbar ist.': 'The addresses the target is reachable at.',
  'Noch keine Gruppe. Gruppen legt man unter „Ziele“ an.': 'No group yet. Groups are created under “Targets”.',
  'Nur Verbindungen mit laufender Anfrage. Die übrigen ließen sich nicht lesen.': 'Only connections with a running request. The others could not be read.',
  'Dazu eine weitere Adresse.': 'Plus one more address.',
  'Dazu {count} weitere Adressen.': 'Plus {count} more addresses.',
  'Weitere': 'Other',
  'Geschützt': 'Protected',
  'Ziele filtern': 'Filter targets',
  'Nur diese Gruppe zeigen': 'Show only this group',
  'Antwortzeit': 'Response time',
  '{size} übertragen': '{size} transferred',
  '{share} Fehler': '{share} errors',
  'Statistik öffnen': 'Open statistics',
};
