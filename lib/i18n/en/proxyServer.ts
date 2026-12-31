import type { Dictionary } from './index';

/** Reverse-Proxy auf dem Server: Meldungen aus `lib/haproxy/`, Routen und Phasen der Läufe. */
export const proxyServer: Dictionary = {
  // lib/haproxy/streams.ts, lib/geoip, Routen der TCP-Weiterleitungen
  'Jede Verbindung geht an das nächste Ziel, der Reihe nach. Der Normalfall.':
    'Each connection goes to the next target in turn. The normal case.',
  'Immer an das Ziel mit den wenigsten offenen Verbindungen. Gut für Datenbanken, deren Verbindungen lange offen bleiben.':
    'Always to the target with the fewest open connections. Good for databases, whose connections stay open for a long time.',
  'Dieselbe Adresse landet immer beim selben Ziel, bis eines ausfällt oder dazukommt.':
    'The same address always reaches the same target, until one fails or is added.',
  'Ein zufällig gewähltes Ziel.':
    'A randomly chosen target.',
  'Port {port} ist auf einem Reverse-Proxy belegt: SSH. Darüber wird dieser Server verwaltet.':
    'Port {port} is in use on a reverse proxy: SSH. This server is managed through it.',
  'Port {port} ist auf einem Reverse-Proxy belegt: HTTP. Darüber läuft die Weiterleitung auf HTTPS.':
    'Port {port} is in use on a reverse proxy: HTTP. It carries the redirect to HTTPS.',
  'Port {port} ist belegt: darüber laufen die Websites.':
    'Port {port} is taken: the websites use it.',
  'Port {port} ist belegt: Strix braucht ihn, um Zertifikate zu erneuern.':
    'Port {port} is taken: Strix needs it to renew certificates.',
  'Es wurde keine Gruppe ausgewählt.': 'No group was selected.',
  'Die Kennung darf nur a-z, 0-9 und _ enthalten und muss mit einem Buchstaben oder einer Ziffer beginnen.':
    'The identifier may only contain a-z, 0-9 and _ and must start with a letter or a digit.',
  'Der Port muss eine ganze Zahl zwischen {min} und {max} sein.': 'The port must be a whole number between {min} and {max}.',
  'Unbekanntes Verteilverfahren.': 'Unknown balancing method.',
  'Mindestens ein Ziel wird benötigt.': 'At least one target is required.',
  'Ungültiger Zielname: {name}': 'Invalid target name: {name}',
  'Der Zielname {name} steht doppelt.':
    'The target name {name} appears twice.',
  'Ungültiges Ziel: {target}. Erwartet wird host:port.': 'Invalid target: {target}. Expected host:port.',
  'Ungültige Gewichtung für {target}: {weight}. HAProxy nimmt eine ganze Zahl von {min} bis {max}.':
    'Invalid weight for {target}: {weight}. HAProxy accepts a whole number from {min} to {max}.',
  'Ungültige Absenderadresse: {source}. Erwartet wird eine IP oder ein CIDR-Block.':
    'Invalid source address: {source}. Expected an IP or a CIDR block.',
  'Die Adresse {address} steht doppelt in der Liste.': 'The address {address} appears twice in the list.',
  'ohne bind-Zeile': 'no bind line',
  'ohne mode-Zeile': 'no mode line',
  'ohne option tcplog': 'no option tcplog',
  'mehrere tcp-request-connection-Regeln': 'multiple tcp-request connection rules',
  'server-Zeilen mit unterschiedlichem check': 'server lines with differing check',
  'Der Name "{name}" ist in der Konfiguration bereits vergeben ({line}).':
    'The name "{name}" is already taken in the configuration ({line}).',
  'Port {port} ist schon durch „{section}“ belegt.':
    'Port {port} is already used by “{section}”.',
  'In der Konfiguration gibt es keinen Marker "# END AUTO {scope} BACKENDS". Ohne ihn ist nicht bestimmbar, wo der Abschnitt hingehört.':
    'The configuration has no marker "# END AUTO {scope} BACKENDS". Without it, there is no way to tell where the section belongs.',
  'Die TCP-Weiterleitung "{id}" steht nicht in der Konfiguration.': 'The TCP forward "{id}" is not in the configuration.',

  'port muss eine ganze Zahl zwischen {min} und {max} sein.': 'port must be a whole number between {min} and {max}.',
  'HAProxy ist nicht erreichbar.': 'HAProxy is not reachable.',
  'Die HAProxy-Konfiguration auf "{server}" ist nicht lesbar.': 'The HAProxy configuration on "{server}" cannot be read.',
  'Auf "{server}" gibt es keine TCP-Weiterleitung mit der Kennung "{id}".':
    'There is no TCP forward with the identifier "{id}" on "{server}".',
  'Die Datei bricht mitten in einer Zahl ab.': 'The file ends in the middle of a number.',
  'Die Datei nennt {count} Länder. Mehr als 256 kann diese Tabelle nicht führen.':
    'The file lists {count} countries. This table cannot hold more than 256.',
  'Das ist keine übersetzte Länder-Tabelle.': 'This is not a compiled country table.',
  'Der Kopf der Länder-Tabelle ist unlesbar.': 'The header of the country table is unreadable.',
  'Der Stand der Datei fehlt oder ist unlesbar. Erwartet wird ein Monat wie 2026-08. DB-IP schreibt ihn in den Dateinamen.':
    'The version of the file is missing or unreadable. Expected a month such as 2026-08. DB-IP puts it in the file name.',
  'Es wurde keine Datei übertragen.': 'No file was uploaded.',
  'Die Datei ist größer als {mb} MB.': 'The file is larger than {mb} MB.',
  'Aus der Datei wurden nur {v4} IPv4- und {v6} IPv6-Bereiche. Erwartet wird der Datensatz „IP to Country Lite" mit den Spalten Anfang, Ende, Ländercode.':
    'The file yielded only {v4} IPv4 and {v6} IPv6 ranges. Expected the "IP to Country Lite" dataset with the columns start, end, country code.',
  'Die Datei ließ sich nicht auspacken.': 'The file could not be unpacked.',
  'db-ip.com leitet zu oft weiter. Die Datei wurde nicht geladen.': 'db-ip.com redirects too often. The file was not downloaded.',

  // lib/haproxy/provision.ts und Nachbarn, bootstrap
  'Der Name "{id}" wird gerade von einem laufenden Vorgang angelegt. Die Dienst-ID ist vergeben.':
    'The name "{id}" is being created by a running task. The service ID is taken.',
  'Den Namen „{name}“ benutzt Strix selbst. Bitte einen anderen wählen.':
    'Strix uses the name “{name}” itself. Please choose another one.',
  'Sperre einer Wildcard gilt auch hier': 'Lock on a wildcard applies here too',
  'Update von Strix': 'Strix update',
  'Auf diesem Server ("{server}") lauscht bereits ein anderer Dienst auf Port {port}. HAProxy könnte ihn beim Neuladen nicht binden, und das fällt der Konfigurationsprüfung nicht auf.':
    'Another service is already listening on port {port} on this server ("{server}"). HAProxy could not bind it on reload, and the configuration check does not notice that.',
  'Die Zugangsdaten ließen sich nicht ablegen: {detail}': 'The credentials could not be stored: {detail}',
  'Die Zugangsdaten sind abgelegt, die Zertifizierungsstelle ließ sich im Container aber nicht hinterlegen: {detail}':
    'The credentials are stored, but the certificate authority could not be added in the container: {detail}',
  'Die Passwortsperre braucht HAProxy 2.4 oder neuer. Hier läuft {version}. Die Sperre auf Adressen geht dort weiterhin.':
    'The password lock requires HAProxy 2.4 or newer. This server runs {version}. The lock by address still works there.',
  '{file} ist nicht lesbar. Ob die Ersteinrichtung durchgelaufen ist, steht in der Übersicht.':
    '{file} is not readable. The overview shows whether the initial setup completed.',
  '{file} ist nicht lesbar.': '{file} is not readable.',
  'Der Dienst "{id}" steht nicht in {file}.': 'The target "{id}" is not in {file}.',
  'Die TCP-Weiterleitung "{id}" steht nicht in {file}.': 'The TCP forward "{id}" is not in {file}.',
  '„{id}“ lässt sich hier nicht entfernen. In der Konfiguration hängen von Hand geschriebene Zeilen daran: {extras}.':
    '“{id}” cannot be removed here. Lines written by hand in the configuration depend on it: {extras}.',
  '„{id}“ wurde nicht über Strix angelegt und lässt sich hier nicht entfernen.':
    '“{id}” was not created through Strix and cannot be removed here.',
  '„{id}“ enthält von Hand ergänzte Einstellungen und lässt sich hier nicht bearbeiten: {extras}. Sie gingen beim Speichern verloren.':
    '“{id}” contains settings added by hand and cannot be edited here: {extras}. They would be lost when saving.',
  '„{id}“ wurde von Hand geändert und lässt sich hier nicht bearbeiten.':
    '“{id}” was changed by hand and cannot be edited here.',

  'Mindestens eine Domain wird benötigt.': 'At least one domain is required.',
  '"{domain}" ist keine gültige Domain.': '"{domain}" is not a valid domain.',
  'In der Konfiguration gebunden von "{name}".': 'Bound in the configuration by "{name}".',
  'Ob auf diesem Server etwas darauf lauscht, ließ sich nicht feststellen.':
    'Whether anything listens on it on this server could not be determined.',
  'Auf diesem Server lauscht bereits ein anderer Dienst darauf.': 'Another service is already listening on it on this server.',
  'Das Entfernen einer Gruppe braucht die Adresse von Strix.': 'Removing a group requires the Strix address.',
  'Kein Reverse-Proxy mit der ID "{wanted}". Strix verwaltet genau einen: "{id}". serverId kann weggelassen werden.':
    'No reverse proxy with the ID "{wanted}". Strix manages exactly one: "{id}". serverId can be omitted.',
  'Es ist keine Log-Quelle bekannt.': 'No log source is known.',
  // Schritte eines Laufs
  'Konfiguration einsetzen': 'Install configuration',
  'Die Konfiguration hat sich geändert, seit sie gelesen wurde. Es wurde nichts überschrieben. Bitte erneut versuchen.':
    'The configuration changed after it was read. Nothing was overwritten. Please try again.',
  'Backup anlegen': 'Create backup',
  'Backup angelegt': 'Backup created',
  'HAProxy neu laden': 'Reload HAProxy',
  'HAProxy neu geladen': 'HAProxy reloaded',
  'Konfiguration eingesetzt und HAProxy neu geladen': 'Configuration installed and HAProxy reloaded',
  'Alte Konfigurations-Backups aufgeräumt': 'Old configuration backups cleaned up',
  'Zertifikat schon vorhanden': 'Certificate already present',
  'Zertifikat ausgestellt': 'Certificate issued',
  'Zertifikat wird ausgestellt': 'Issuing certificate',
  'Zertifikat ausrollen': 'Deploy certificate',
  'Zertifikat ausgerollt': 'Certificate deployed',
  'Zertifikat aus der Erneuerung genommen': 'Certificate removed from renewal',
  'Zertifikat bleibt stehen': 'Certificate kept',
  'Altes Zertifikat bleibt stehen': 'Old certificate kept',
  'Zertifikat unverändert': 'Certificate unchanged',
  'Die Domains sind dieselben geblieben, es wurde keins beantragt.': 'The domains are unchanged, no certificate was requested.',
  'Neue Konfiguration prüfen': 'Check new configuration',
  'Neue Konfiguration geprüft': 'New configuration checked',
  'Konfiguration prüfen': 'Check configuration',
  'Konfiguration geprüft': 'Configuration checked',
  'Weder in der Konfiguration noch auf diesem Server hält ihn jemand.': 'Nothing holds it, neither in the configuration nor on this server.',
  'Keine Änderung': 'No change',
  'Die Konfiguration steht bereits so da. Es wurde nichts geschrieben.': 'The configuration is already in this state. Nothing was written.',
  'Nichts zu schreiben': 'Nothing to write',
  'Keine Fehlerdatei weicht von der Vorlage ab.': 'No error file differs from the template.',
  'Strix wurde neu gestartet, während der Vorgang lief. Die Schritte unten sind die, die noch abgeschlossen wurden; ob der letzte begonnene durchkam, sagt die Konfiguration von HAProxy.':
    'Strix was restarted while the task was running. The steps below are the ones that still completed; the HAProxy configuration shows whether the last one started went through.',
  // Zertifikatsordner und die Ersteinrichtung (`lib/bootstrap.ts`), gezeigt in der Übersicht
  'Platzhalter-Zertifikat': 'Placeholder certificate',
  'Es liegen schon Zertifikate vor.': 'Certificates are already present.',
  'Selbst signiertes Zertifikat angelegt.': 'Self-signed certificate created.',
  'Alle Fehlerseiten liegen vor.': 'All error pages are present.',
  'Konfiguration': 'Configuration',
  'Grundkonfiguration angelegt.': 'Base configuration created.',
  'Grundkonfiguration angelegt (ohne IPv6, die Maschine hat keins).': 'Base configuration created (without IPv6, the machine has none).',
  'läuft': 'running',
  'war gestoppt und wurde gestartet.': 'was stopped and has been started.',
  'hing in einer Neustartschleife und wurde neu gestartet.': 'was stuck in a restart loop and has been restarted.',
  'Ein Update ist mitten im Tausch abgebrochen. Der bisherige Container läuft wieder.': 'An update was interrupted while replacing the container. The previous container is running again.',
  'Ein Update ist mitten im Tausch abgebrochen, und der bisherige Container ließ sich nicht starten.':
    'An update was interrupted while replacing the container, and the previous container could not be started.',
  'Verzeichnisse': 'Directories',
  // lib/haproxy/import.ts, import-run.ts, Routen des Imports
  'Die Konfiguration ist größer als {size} MB.': 'The configuration is larger than {size} MB.',
  'Die HAProxy-Konfiguration ist nicht lesbar. Der Zustand steht in der Übersicht.':
    'The HAProxy configuration cannot be read. The overview shows its status.',
  'Es wurde kein Eintrag ausgewählt.': 'No entry was selected.',
  'Die Gruppe „{name}" gibt es nicht oder nicht vollständig.': 'The group "{name}" does not exist or is incomplete.',
  'Die Auswahl passt nicht zum Text. Lassen Sie die Vorschau neu berechnen.':
    'The selection does not match the text. Recalculate the preview.',
  '{entry} lässt sich nicht mehr übernehmen: {reason} Lassen Sie die Vorschau neu berechnen.':
    '{entry} can no longer be imported: {reason} Recalculate the preview.',
  '{entry} lässt sich nicht mehr übernehmen. Lassen Sie die Vorschau neu berechnen.':
    '{entry} can no longer be imported. Recalculate the preview.',
  '{domain} und {count} weitere': '{domain} and {count} more',
  'Import abgebrochen': 'Import canceled',
  'Die Gruppe ließ sich nicht anlegen. Ohne sie gibt es keine Stelle für die Einträge.':
    'The group could not be created. Without it, there is no place for the entries.',
  'Der Eintrag hat weder Domain noch Port.': 'The entry has neither a domain nor a port.',
  'Zusammenfassung': 'Summary',
  'Es wurde keine Konfiguration übergeben.': 'No configuration was provided.',
  'Das ist keine Textdatei.': 'This is not a text file.',
  'Ein Anführungszeichen ist nicht geschlossen.': 'A quotation mark is not closed.',
  'Ein \\ am Zeilenende setzt in HAProxy keine Zeile fort. So lädt HAProxy die Datei nicht.':
    'A \\ at the end of a line does not continue the line in HAProxy. HAProxy does not load the file like this.',
  'Steht vor dem ersten Abschnitt.': 'Appears before the first section.',
  'Leere Bedingung.': 'Empty condition.',
  'Die Werte stehen in einer Datei (-f), die hier nicht vorliegt.':
    'The values are in a file (-f) that is not available here.',
  'Den Schalter {flag} kennt Strix an einer Bedingung nicht.': 'Strix does not support the flag {flag} in a condition.',
  '{criterion} mit -m {method} lässt offen, welcher Vergleich gilt.':
    '{criterion} with -m {method} leaves open which match applies.',
  'Der Vergleich „{match}" auf den Hostnamen lässt sich nicht als Liste von Domains schreiben.':
    'The match "{match}" on the host name cannot be written as a list of domains.',
  'Die Umwandlung {converter} kennt Strix nicht.': 'Strix does not support the converter {converter}.',
  'Die Bedingung nennt keine Domain.': 'The condition names no domain.',
  '{value}: ein Stern ist in diesem Vergleich ein Zeichen und keine Wildcard.':
    '{value}: in this match, an asterisk is a literal character, not a wildcard.',
  '{criterion} {value} trifft den Namen auch als Teil eines längeren. Übernommen werden {domain} und *.{domain}.':
    '{criterion} {value} also matches the name as part of a longer one. Imported as {domain} and *.{domain}.',
  '{criterion} {value} ohne führenden Punkt trifft auch Namen wie x{domain}. Übernommen werden {domain} und *.{domain}.':
    '{criterion} {value} without a leading dot also matches names like x{domain}. Imported as {domain} and *.{domain}.',
  '{domain} ist keine Domain, die Strix anlegen kann.': '{domain} is not a domain Strix can create.',
  'Einen Pfadvergleich ohne Groß- und Kleinschreibung (-i) kennt Strix nicht.':
    'Strix does not support case-insensitive path matching (-i).',
  'Die Bedingung nennt keinen Pfad.': 'The condition names no path.',
  '{path} ist kein Pfad, wie Strix ihn vergleicht.': '{path} is not a path Strix can match.',
  '{value}: keine Adresse oder kein CIDR-Block.': '{value}: not an address or CIDR block.',
  'Die Bedingung {condition} lässt sich in Strix nicht abbilden.':
    'The condition {condition} cannot be represented in Strix.',
  'Die ACL mischt Bedingungen verschiedener Art.': 'The ACL mixes conditions of different kinds.',
  'Die ACL {acl} ist nicht definiert oder eine eingebaute, die Strix nicht abbildet.':
    'The ACL {acl} is not defined or is a built-in one that Strix does not represent.',
  '„{line}": server-Zeile ohne Name oder Adresse.': '"{line}": server line without a name or address.',
  'Der Servername {name} enthält Zeichen, die Strix nicht schreibt.':
    'The server name {name} contains characters Strix does not write.',
  'server {name}: die Adresse {address} ist kein host:port.': 'server {name}: the address {address} is not host:port.',
  'server {name}: IPv6-Ziele ({address}) kennt Strix noch nicht.':
    'server {name}: Strix does not support IPv6 targets ({address}) yet.',
  'server {name}: {address} hat keinen Port. HAProxy nähme dann den Port der Anfrage.':
    'server {name}: {address} has no port. HAProxy would then use the port of the request.',
  'server {name}: {address} ist kein Ziel, wie Strix es schreibt (host:port).':
    'server {name}: {address} is not a target in the form Strix writes (host:port).',
  'server {name}: die Gewichtung {weight} nimmt HAProxy nicht.':
    'server {name}: HAProxy does not accept the weight {weight}.',
  'server {name}: {options} bildet Strix nicht ab.': 'server {name}: Strix does not represent {options}.',
  'server {name}: {options} ohne ssl kennt Strix nicht.': 'server {name}: Strix does not support {options} without ssl.',
  'server {name}: ca-file mit verify none kennt Strix nicht.': 'server {name}: Strix does not support ca-file with verify none.',
  'server {name}: Strix schickt dem Ziel die Domain der Anfrage als SNI.':
    'server {name}: Strix sends the domain of the request to the target as SNI.',
  'server {name}: verify {verify} kennt HAProxy nicht.': 'server {name}: HAProxy does not know verify {verify}.',
  'server {name}: ssl prüft das Zertifikat, aber ohne ca-file. So lädt HAProxy die Zeile nicht.':
    'server {name}: ssl verifies the certificate, but there is no ca-file. HAProxy does not load the line like this.',
  'Die Ziele sprechen teils HTTP, teils HTTPS. Strix kennt eine Art je Backend.':
    'Some targets speak HTTP, others HTTPS. Strix supports one kind per backend.',
  'HTTPS zum Ziel': 'HTTPS to the target',
  'HTTPS zum Ziel, Zertifikat geprüft': 'HTTPS to the target, certificate verified',
  'HTTPS zum Ziel, Zertifikat geprüft gegen {name}': 'HTTPS to the target, certificate verified against {name}',
  'server {name}: verifyhost wirkt nur mit verify required. Hier wird das Zertifikat nicht geprüft.':
    'server {name}: verifyhost only takes effect with verify required. Here the certificate is not verified.',
  'server {name}: Strix prüft das Zertifikat gegen die Domain der Anfrage (sni req.hdr(host)) oder gegen einen festen Namen (sni str(name)). Hier wird es anders geprüft, das Ziel könnte danach durchfallen.':
    'server {name}: Strix verifies the certificate against the domain of the request (sni req.hdr(host)) or against a fixed name (sni str(name)). Here it is verified differently, the target could fail afterwards.',
  'server {name}: verifyhost {host} neben einem SNI aus der Domain der Anfrage. Strix prüft gegen einen Namen, nicht gegen zwei.':
    'server {name}: verifyhost {host} next to an SNI from the domain of the request. Strix verifies against one name, not two.',
  'server {name}: SNI {sni} und verifyhost {host} nennen verschiedene Namen. Strix prüft gegen einen.':
    'server {name}: SNI {sni} and verifyhost {host} name different names. Strix verifies against one.',
  'server {name}: {host} ist kein Name, gegen den Strix ein Zertifikat prüft.':
    'server {name}: {host} is not a name Strix verifies a certificate against.',
  'server {name}: Strix schickt dem Ziel {host} als SNI und prüft das Zertifikat dagegen.':
    'server {name}: Strix sends {host} to the target as SNI and verifies the certificate against it.',
  'Die Zertifikate der Ziele werden gegen verschiedene Namen geprüft. Strix kennt einen Namen je Backend.':
    'The certificates of the targets are verified against different names. Strix knows one name per backend.',
  '„{name}" ist kein Name, gegen den sich ein Zertifikat prüfen lässt. Erwartet wird ein Hostname wie app01.intern.example: kleingeschrieben, ohne Stern, ohne Port, keine IP-Adresse.':
    '"{name}" is not a name a certificate can be verified against. Expected is a hostname such as app01.intern.example: lowercase, no wildcard, no port, no IP address.',
  'server {name}: Die CA-Datei {file} liegt nicht bei den hinterlegten Zertifizierungsstellen ({dir}). Hinterlegen Sie sie unter Zertifikate und wählen Sie sie danach am Ziel aus.':
    'server {name}: The CA file {file} is not among the added certificate authorities ({dir}). Add it under Certificates and then pick it on the target.',
  'Pfad-Regel: {what}': 'Path rule: {what}',
  'ssl an einer server-Zeile kennt Strix bei einer TCP-Weiterleitung nicht: sie reicht durch, was kommt.':
    'Strix does not support ssl on a server line of a TCP forward: it passes through whatever arrives.',
  'Den Code {code} kennt Strix nicht, nur 301 und 302.': 'Strix does not support the code {code}, only 301 and 302.',
  'Die Angabe {option} an der Weiterleitung kennt Strix nicht.':
    'Strix does not support the option {option} on a redirect.',
  'Das Ziel {target} ist keine vollständige Adresse, wie Strix sie verlangt (https://…).':
    'The target {target} is not a complete address as Strix requires it (https://…).',
  'Zeile {line}: {reason}': 'Line {line}: {reason}',
  '„{line}" setzt eine Umgebungsvariable ein, deren Wert hier niemand kennt.':
    '"{line}" uses an environment variable whose value is unknown here.',

  '„{line}": ein Verfahren mit Parameter oder ein zweites kennt Strix nicht.':
    '"{line}": Strix does not support an algorithm with a parameter or a second one.',
  'option forwardfor entfällt: Strix setzt X-Forwarded-For in seinen globalen Einstellungen für alle Ziele.':
    'option forwardfor is dropped: Strix sets X-Forwarded-For for all targets in its global settings.',
  'timeout tunnel {value}: Strix kennt für lange Verbindungen genau eine Stunde.':
    'timeout tunnel {value}: for long connections, Strix supports exactly one hour.',
  '„{line}": ein Header mit Ausdruck oder Bedingung lässt sich nur als fester Text übernehmen.':
    '"{line}": a header with an expression or condition can only be imported as fixed text.',
  '„{line}": nur eine Weiterleitung ohne Bedingung lässt sich übernehmen.':
    '"{line}": only a redirect without a condition can be imported.',
  '„{line}": Strix kennt hier nur eine Liste erlaubter Absender.':
    '"{line}": here, Strix only supports a list of allowed sources.',
  'Die Statistikseite von HAProxy übernimmt Strix nicht. Es zeigt eigene Zahlen.':
    'Strix does not import the HAProxy stats page. It shows its own figures.',
  '„{line}" bildet Strix nicht ab.': 'Strix does not represent "{line}".',
  'Mehrere Absenderlisten: Strix kennt eine.': 'Several source lists: Strix supports one.',
  'Lief bisher ohne TLS ({section}). In Strix läuft es über HTTPS mit eigenem Zertifikat, Port 80 leitet um.':
    'Previously ran without TLS ({section}). In Strix it runs over HTTPS with its own certificate, port 80 redirects.',
  'Ports, TLS, Timeouts und Protokoll eines Frontends übernimmt Strix nicht: es bringt sein eigenes Frontend mit. Auch die Zertifikate hinter „crt" nicht, sie werden neu ausgestellt.':
    'Strix does not import the ports, TLS, timeouts and protocol of a frontend: it brings its own frontend. The certificates behind "crt" are not imported either, they are issued anew.',
  'Ports, TLS, Timeouts und Protokoll eines Frontends übernimmt Strix nicht: es bringt sein eigenes Frontend mit.':
    'Strix does not import the ports, TLS, timeouts and protocol of a frontend: it brings its own frontend.',
  'Die Umleitung auf HTTPS macht Strix selbst, auf Port 80.': 'Strix handles the redirect to HTTPS itself, on port 80.',
  'Diese Art Weiterleitung kennt Strix nicht.': 'Strix does not support this kind of redirect.',
  'Die Zeile setzt eine Umgebungsvariable ein, deren Wert hier niemand kennt.':
    'The line uses an environment variable whose value is unknown here.',
  'Die Weiterleitung hängt an keiner Domain und gälte für alle. Das kennt Strix nicht.':
    'The redirect is not tied to a domain and would apply to all. Strix does not support that.',
  'Die Weiterleitung hat eine Bedingung über die Domain hinaus.': 'The redirect has a condition beyond the domain.',
  '{domain} wird schon in Zeile {line} weitergeleitet. Diese Regel kam nie zum Zug.':
    '{domain} is already redirected in line {line}. This rule never took effect.',
  'Die Weiche bestimmt ihr Backend erst zur Laufzeit (Ausdruck oder Map-Datei). Das kennt Strix nicht.':
    'The use_backend rule picks its backend only at runtime (expression or map file). Strix does not support that.',
  'Das Backend {backend} steht nicht in der Datei.': 'The backend {backend} is not in the file.',
  'Eine Weiche ohne Bedingung nimmt allen Domains darunter den Verkehr. Das kennt Strix nicht.':
    'A use_backend rule without a condition takes the traffic of all domains below it. Strix does not support that.',
  '{reason} Die Weiche kann damit jede Domain treffen.':
    '{reason} The use_backend rule can therefore match any domain.',
  'Die Weiche hängt an keiner Domain und gälte für alle. Das kennt Strix nicht.':
    'The use_backend rule is not tied to a domain and would apply to all. Strix does not support that.',
  'Eine Weiche mit „unless" kennt Strix nicht.': 'Strix does not support a use_backend rule with "unless".',
  'Die Weiche hängt außer an der Domain an {terms} ({reason}).':
    'Besides the domain, the use_backend rule depends on {terms} ({reason}).',
  'Die Weiche hängt außer an der Domain an {terms}.': 'Besides the domain, the use_backend rule depends on {terms}.',
  'Die Weiche verlangt zwei Domain-Bedingungen zugleich.':
    'The use_backend rule requires two domain conditions at once.',
  'Die Weiche verlangt zwei Pfad-Bedingungen zugleich.': 'The use_backend rule requires two path conditions at once.',
  'Zeile {line} steht davor und kann auch diese Domain treffen. Strix übernimmt sie nicht, ohne sie ginge ein Teil des Verkehrs woanders hin als bisher.':
    'Line {line} comes first and can also match this domain. Strix does not import it, and without it part of the traffic would go somewhere else than before.',
  'Zeile {line}: {domain} (Zeile {earlier}) greift vorher. In Strix käme diese Domain zuerst zum Zug, das änderte, wohin ihr Verkehr geht.':
    'Line {line}: {domain} (line {earlier}) matches first. In Strix this domain would be matched first, which would change where its traffic goes.',
  '{domain} wird schon in Zeile {line} weitergeleitet. Diese Weiche kam nie zum Zug.':
    '{domain} is already redirected in line {line}. This use_backend rule never took effect.',
  '{domain} geht schon in Zeile {line} an {backend}. Diese Weiche kam nie zum Zug.':
    '{domain} already goes to {backend} in line {line}. This use_backend rule never took effect.',
  'Die Pfade {paths} hat {domain} schon weiter oben. Diese Weiche kam nie zum Zug.':
    '{domain} already has the paths {paths} further up. This use_backend rule never took effect.',
  'Eine Lua-Aktion für diese Domain übernimmt Strix nicht.': 'Strix does not import a Lua action for this domain.',
  'Die Regel „{rule}" für diese Domain bildet Strix nicht ab.':
    'Strix does not represent the rule "{rule}" for this domain.',
  'Lua-Aktionen übernimmt Strix nicht.': 'Strix does not import Lua actions.',
  'Die Regel gilt für alle Domains des Frontends. Was für alle gelten soll, steht in Strix unter Einstellungen, HAProxy.':
    'The rule applies to all domains of the frontend. In Strix, what applies to all is under Settings, HAProxy.',
  'Die Regel „{rule}“ beschränkt den Zugriff für alle Domains dieses Frontends. Strix übernimmt sie nicht, importiert wäre die Domain für jeden erreichbar. Erst unter Zugriff den Zugriffsschutz einrichten oder die Sperre am Ziel setzen.':
    'The rule “{rule}” restricts access for all domains of this frontend. Strix does not import it; imported, the domain would be reachable for everyone. First set up access protection under Access, or set the lock on the target.',
  'Zeile {line}: Die Regel „{rule}“ beschränkt den Zugriff auf {domain}. Diese Domain liegt unter der Wildcard, und Strix übernimmt die Regel nicht: importiert wäre sie für jeden erreichbar. Legen Sie die Wildcard von Hand an und sperren Sie die Domain dort.':
    'Line {line}: The rule “{rule}” restricts access to {domain}. This domain is covered by the wildcard, and Strix does not import the rule: imported, it would be reachable for everyone. Create the wildcard by hand and lock the domain there.',
  'Das Frontend ist abgeschaltet (disabled). Importiert liefe die Domain.': 'The frontend is switched off (disabled). Imported, the domain would be live.',
  'Das Ziel bekäme keine Anfrage: {other} steht in der Konfiguration weiter oben und bedient {domains} schon mit einer Wildcard. Legen Sie es in dieselbe Gruppe wie {other}, dort stehen genaue Domains vor der Wildcard.':
    'The target would receive no requests: {other} is further up in the configuration and already serves {domains} with a wildcard. Put it into the same group as {other}; there, exact domains come before the wildcard.',
  'Die Wildcard nähme dem Ziel {other} alle Anfragen ab: seine Gruppe steht in der Konfiguration weiter unten. Legen Sie das Ziel in die Gruppe von {other}, dort stehen genaue Domains vor der Wildcard.':
    'The wildcard would take all requests away from the target {other}: its group is further down in the configuration. Put the target into the group of {other}; there, exact domains come before the wildcard.',
  'Bindungen und Tabellen im Frontend bildet Strix nicht ab.':
    'Strix does not represent server bindings and stick tables in the frontend.',
  'Was keine Weiche trifft, ging an {backend}. In Strix antwortet an dieser Stelle die Seite für unbekannte Domains.':
    'Whatever matched no use_backend rule went to {backend}. In Strix, the page for unknown domains answers there.',
  'Die Ziele dieses listen-Abschnitts bekommen alles, was keine Weiche trifft. Das kennt Strix nicht.':
    'The targets of this listen section receive everything that matches no use_backend rule. Strix does not support that.',
  '{domain} hat nur Pfad-Regeln und keine Weiche für den Rest. Strix braucht für jede Domain ein Ziel.':
    '{domain} has only path rules and no use_backend rule for the rest. Strix needs a target for every domain.',
  'Lief bisher auf Port {ports}. In Strix läuft es auf 443.': 'Previously ran on port {ports}. In Strix it runs on 443.',
  '{section} nennt keinen mode, auch nicht über defaults. Weil er HTTP benutzt, gilt er als mode http.':
    '{section} names no mode, not even through defaults. Because it uses HTTP, it is treated as mode http.',
  '{domain} geht in {sources} woanders hin als in {section}. Strix kennt einen Weg je Domain.':
    '{domain} goes somewhere else in {sources} than in {section}. Strix supports one route per domain.',
  'Nur ein Teil der Ziele wird geprüft. Strix prüft alle oder keins.':
    'Only some of the targets are checked. Strix checks all or none.',
  'Der Healthcheck braucht eine Domain ohne Stern. Ohne ihn verteilte HAProxy auch auf tote Ziele.':
    'The healthcheck needs a domain without an asterisk. Without it, HAProxy would also send traffic to dead targets.',
  'Der Healthcheck entfällt: er braucht eine Domain ohne Stern.':
    'The healthcheck is dropped: it needs a domain without an asterisk.',
  'Die Ziele werden über die Verbindung geprüft (check ohne option httpchk). Strix kennt am Hauptziel nur die HTTP-Prüfung.':
    'The targets are checked by connection (check without option httpchk). For the main target, Strix only supports the HTTP check.',
  'Die Verbindungsprüfung entfällt. Bei einem einzigen Ziel ändert das nichts daran, wohin der Verkehr geht.':
    'The connection check is dropped. With a single target, this does not change where the traffic goes.',
  'Cookie-Marken auf den server-Zeilen ohne cookie-Zeile im Backend.':
    'Cookie values on the server lines without a cookie line in the backend.',
  'cookie {name} {options}: Strix kennt nur einen Cookie, den HAProxy selbst setzt (insert).':
    'cookie {name} {options}: Strix only supports a cookie that HAProxy sets itself (insert).',
  'Die Angaben {options} am Cookie kennt Strix nicht.': 'Strix does not support the options {options} on the cookie.',
  'Die Sitzungsbindung steht nicht auf jeder server-Zeile.': 'Session persistence is not set on every server line.',
  'Die Sitzungsbindung heißt in Strix {cookie} und trägt den Servernamen. Bestehende Bindungen gehen beim ersten Aufruf einmal verloren.':
    'In Strix, the session persistence cookie is called {cookie} and carries the server name. Existing sessions lose their binding once, on the first request.',
  'Das Backend {backend} läuft in mode {mode} hinter einem HTTP-Frontend.':
    'The backend {backend} runs in mode {mode} behind an HTTP frontend.',
  'Das Backend leitet weiter und hat zugleich Ziele.': 'The backend redirects and has targets at the same time.',
  'Das Backend leitet weiter und trägt daneben Einstellungen für Ziele.':
    'The backend redirects and also carries settings for targets.',
  'Das Backend {backend} hat kein Ziel.': 'The backend {backend} has no target.',
  'Das Verfahren balance {balance} kennt Strix nicht.': 'Strix does not support the algorithm balance {balance}.',
  'Pfad-Regel {paths} (backend {backend})': 'Path rule {paths} (backend {backend})',
  '{rule}: eine Weiterleitung als Pfad-Regel kennt Strix nicht.':
    '{rule}: Strix does not support a redirect as a path rule.',
  '{rule}: kein Ziel.': '{rule}: no target.',
  '{rule}: ein Verfahren an einer Pfad-Regel kennt Strix nicht.':
    '{rule}: Strix does not support an algorithm on a path rule.',
  '{rule}: eine Sitzungsbindung an einer Pfad-Regel kennt Strix nicht.':
    '{rule}: Strix does not support session persistence on a path rule.',
  '{rule}: eine HTTP-Prüfung an einer Pfad-Regel kennt Strix nicht, nur check.':
    '{rule}: Strix does not support an HTTP check on a path rule, only check.',
  '{rule}: eine Gewichtung an einer Pfad-Regel kennt Strix nicht.':
    '{rule}: Strix does not support a weight on a path rule.',
  '{rule}: nur ein Teil der Ziele wird geprüft.': '{rule}: only some of the targets are checked.',
  'Eine Weiterleitung mit Pfad-Regeln kennt Strix nicht.': 'Strix does not support a redirect with path rules.',
  '{target} (Gewicht {weight})': '{target} (weight {weight})',
  '{code}, mit Pfad': '{code}, with path',
  '{code}, ohne Pfad': '{code}, without path',
  'Header an das Ziel: {name}': 'Header to the target: {name}',
  'Header an den Besucher: {name}': 'Header to the visitor: {name}',
  'Der Abschnitt hat keine bind-Zeile.': 'The section has no bind line.',
  'Der Abschnitt bindet mehrere oder keine lesbaren Ports. Strix kennt einen je Weiterleitung.':
    'The section binds several ports or none that can be read. Strix supports one per TCP forward.',
  'TLS am Port (bind … ssl) kennt Strix bei einer TCP-Weiterleitung nicht: es reicht durch.':
    'Strix does not support TLS on the port (bind … ssl) for a TCP forward: it passes the traffic through.',
  'Der Port ist an eine bestimmte Adresse gebunden. Strix bindet an alle, der Port stünde danach weiter offen als vorher.':
    'The port is bound to a specific address. Strix binds to all, so the port would be more open than before.',
  'Das Frontend lauscht nur an einer internen Adresse. Strix lauscht an allen, importiert wäre die Domain für jeden erreichbar. Legen Sie das Ziel von Hand an und sperren Sie es dabei auf die Adressen, die hineindürfen.':
    'The frontend only listens on an internal address. Strix listens on all of them, so the imported domain would be reachable for everyone. Create the target by hand and restrict it to the addresses that may enter.',
  'Die Regel „{rule}“ steht in den Vorgaben (defaults) und gilt auch hier. Strix übernimmt sie nicht, das Ziel verhielte sich danach anders als bisher.':
    'The rule "{rule}" is in the defaults section and applies here too. Strix does not import it, so the target would behave differently than before.',
  '„{line}“ steht in den Vorgaben (defaults) und gilt für jedes Ziel hier. Strix übernimmt es von dort nicht. Schreiben Sie die Angaben in die server-Zeilen dieses Abschnitts.':
    '"{line}" is in the defaults section and applies to every server here. Strix does not import it from there. Put the options on the server lines of this section.',
  '„{line}“ steht in den Vorgaben (defaults) und gilt auch hier. Strix übernimmt es von dort nicht. Schreiben Sie die Zeile in diesen Abschnitt.':
    '"{line}" is in the defaults section and applies here too. Strix does not import it from there. Put the line into this section.',
  'Die Angaben {options} an bind kennt Strix nicht.': 'Strix does not support the options {options} on bind.',
  'Strix bindet den Port mit „bind :Port" wie jede TCP-Weiterleitung, ohne eigene IPv6-Zeile.':
    'Strix binds the port with "bind :Port" like every TCP forward, without a separate IPv6 line.',
  'Die Weiterleitung hat kein Ziel.': 'The TCP forward has no target.',
  'Das Verfahren balance {balance} kennt Strix in mode tcp nicht.':
    'Strix does not support the algorithm balance {balance} in mode tcp.',
  'Eine Cookie-Marke gibt es in mode tcp nicht.': 'Cookie values do not exist in mode tcp.',
  'nur von {sources}': 'only from {sources}',
  'offen für alle': 'open to all',
  'Globale Einstellungen übernimmt Strix nicht: es bringt eigene mit (Prozess, Log, Statistik, TLS-Vorgaben).':
    'Strix does not import global settings: it brings its own (process, log, stats, TLS defaults).',
  'Die Vorgaben (Timeouts, Log, Fehlerseiten) übernimmt Strix nicht: es bringt eigene mit.':
    'Strix does not import the defaults (timeouts, log, error pages): it brings its own.',
  'Benutzerlisten für Basic-Auth kennt Strix nicht. Für einen Zugang mit Passwort gibt es am Eintrag die Passwortsperre.':
    'Strix does not support user lists for basic auth. For access with a password, each entry has the password lock.',
  '{line} (Zeile {from} bis {to})': '{line} (lines {from} to {to})',
  '{line} (Zeile {from})': '{line} (line {from})',
  'Lua-Skripte übernimmt Strix nicht.': 'Strix does not import Lua scripts.',
  'Abschnitte der Art {kind} kennt Strix nicht.': 'Strix does not support sections of type {kind}.',
  'mode {mode} kennt Strix nicht.': 'Strix does not support mode {mode}.',
  'Das Frontend hat kein default_backend.': 'The frontend has no default_backend.',
  'Das Backend {backend} läuft nicht in mode tcp.': 'The backend {backend} does not run in mode tcp.',
  'Das Frontend trägt eigene server-Zeilen.': 'The frontend has its own server lines.',
  'Die Absenderliste steht im Backend. Strix erwartet sie am Port.':
    'The source list is in the backend. Strix expects it on the port.',
  'Auf dieses Backend zeigt keine Weiche. Es wird nicht übernommen.':
    'No use_backend rule points to this backend. It is not imported.',
  'Port {port} steht schon in Zeile {line}.': 'Port {port} already appears in line {line}.',
  'Die Beschreibung „{text}“ entfällt: ein Ziel heißt in Strix nach seiner Domain.':
    'The description “{text}” is dropped: in Strix a target is named after its domain.',
  'Der Name darf höchstens {max} Zeichen haben und keine Zeilenumbrüche.':
    'The name can have at most {max} characters and no line breaks.',
  'Die Domain {domain} wird in Strix schon von „{service}" bedient.':
    'In Strix, the domain {domain} is already served by "{service}".',
  'Zertifikate lassen sich gerade nicht ausstellen. Der Zustand steht in der Übersicht.':
    'Certificates cannot be issued right now. The state is on the overview.',
  'Port {port} ist in Strix schon gebunden ({section}).': 'Port {port} is already bound in Strix ({section}).',
  'Die Gruppe {name} gibt es schon. Wählen Sie sie oben aus.': 'The group {name} already exists. Select it above.',
  // lib/haproxy/config.ts, challenge.ts, protected.ts, dns-credentials.ts, runner.ts, Phasen, Routen
  'Unbekannter DNS-Anbieter.': 'Unknown DNS provider.',
  'Reverse-Proxy-Vorgang nicht gefunden.': 'Reverse proxy task not found.',
  'Es wurde keine Gruppe angegeben.': 'No group was given.',
  'Es wurde kein HAProxy-Log gefunden. Strix schreibt das Log des HAProxy-Containers nach /var/log/haproxy/haproxy.log mit. Liegt dort nichts, hat HAProxy noch keine Anfrage protokolliert oder läuft nicht.': 'No HAProxy log was found. Strix copies the log of the HAProxy container to /var/log/haproxy/haproxy.log. If nothing is there, HAProxy has not logged a request yet or is not running.',
  'Auf "{server}" gibt es kein Ziel mit der ID "{id}".': 'There is no target with the ID "{id}" on "{server}".',
  'Wartet': 'Waiting',
  'Prüfung': 'Check',
  'Aufräumen': 'Clean up',
  'Fertig': 'Done',
  'Anfrage': 'Request',
  'Ungültiger Header-Name: „{name}". Erlaubt sind Buchstaben, Ziffern und der Bindestrich.': 'Invalid header name: "{name}". Letters, digits and the hyphen are allowed.',
  'Der Header-Name {name} ist länger als {max} Zeichen.': 'The header name {name} is longer than {max} characters.',
  'Der Header {name} gehört zur Übertragung selbst und lässt sich nicht fest setzen.': 'The header {name} belongs to the transfer itself and cannot be set to a fixed value.',
  'Der Header {name} braucht einen Wert.': 'The header {name} needs a value.',
  'Der Wert von {name} ist länger als {max} Zeichen.': 'The value of {name} is longer than {max} characters.',
  'Der Wert von {name} enthält ein Zeichen, das hier nicht geht. Erlaubt sind druckbare ASCII-Zeichen, keine Umlaute und keine Zeilenumbrüche.': 'The value of {name} contains a character that is not allowed here. Printable ASCII characters are allowed, no umlauts and no line breaks.',
  'Der Wert von {name} beginnt oder endet mit einem Leerzeichen.': 'The value of {name} starts or ends with a space.',
  'In den Headern der Anfrage stehen mehr als {max} Einträge.': 'The request headers have more than {max} entries.',
  'In den Headern der Antwort stehen mehr als {max} Einträge.': 'The response headers have more than {max} entries.',
  'Der Header {name} steht doppelt in den Headern der Anfrage.': 'The header {name} appears twice in the request headers.',
  'Der Header {name} steht doppelt in den Headern der Antwort.': 'The header {name} appears twice in the response headers.',
  'Empfohlene Header (OWASP)': 'Recommended headers (OWASP)',
  'Übersicht der Header (MDN)': 'Header reference (MDN)',
  'Unbekanntes Preset.': 'Unknown preset.',
  'Jede Anfrage geht an das nächste Ziel, der Reihe nach. Der Normalfall.':
    'Each request goes to the next target in turn. The normal case.',
  'Immer an das Ziel mit den wenigsten offenen Verbindungen. Gut, wenn Anfragen unterschiedlich lange dauern, etwa bei Downloads.':
    'Always to the target with the fewest open connections. Good when requests take different amounts of time, such as downloads.',
  'balance source: aus der Quell-IP wird ein Hash, und der bestimmt das Ziel. Dieselbe Adresse landet damit immer beim selben Server, ohne Cookie. Die Bindung bricht allerdings, sobald ein Ziel ausfällt oder dazukommt — dann rechnet der Hash für alle neu.': 'balance source: the source IP is hashed, and the hash picks the target. The same address always lands on the same server, without a cookie. The binding breaks as soon as a target fails or is added, because the hash is then recalculated for everyone.',
  'Derselbe Pfad landet immer beim selben Ziel. Gedacht für Zwischenspeicher vor statischen Inhalten.':
    'The same path always reaches the same target. Meant for caches in front of static content.',

  'Die Dienst-ID darf nur a-z, 0-9 und _ enthalten und muss mit einem Buchstaben oder einer Ziffer beginnen.': 'The service ID may only contain a-z, 0-9 and _ and must start with a letter or a digit.',
  'Eine Wildcard wird als *.beispiel.example geschrieben: {domain}': 'A wildcard is written as *.example.com: {domain}',
  'Ungültiger Domainname: {domain}': 'Invalid domain name: {domain}',
  'Die Domain {domain} steht doppelt in der Liste.': 'The domain {domain} appears twice in the list.',
  'Die Weiterleitung braucht ein Ziel.': 'The redirect needs a target.',
  'Ungültiges Weiterleitungsziel: {target}. Erwartet wird eine vollständige Adresse wie https://beispiel.example.': 'Invalid redirect target: {target}. Expected a full address like https://example.com.',
  'Entweder die Domains gehen an ein Ziel, oder sie werden weitergeleitet. Beides zugleich geht nicht.':
    'Either the domains go to a target or they are redirected. Both at once is not possible.',
  'Eine Weiterleitung und Pfad-Regeln schließen sich aus.':
    'A redirect and path rules exclude each other.',
  'Eine Weiterleitung hat keine Header und keine langen Verbindungen.':
    'A redirect has no headers and no long connections.',
  'Bei einer Weiterleitung gibt es nichts zu verteilen.':
    'There is nothing to balance for a redirect.',
  'Eine Weiterleitung hat keine Sitzungsbindung.':
    'A redirect has no session affinity.',
  'Die Domain {domain} gehört nicht zu diesem Eintrag und lässt sich hier nicht sperren.': 'The domain {domain} does not belong to this entry and cannot be locked here.',
  'Die Domain {domain} steht doppelt in der Sperrliste.': 'The domain {domain} appears twice in the lock list.',
  'Eine Passwortsperre braucht mindestens eine gesperrte Domain.': 'A password lock needs at least one locked domain.',
  'Die Angaben der Passwortsperre haben nicht die erwartete Form.': 'The password lock data does not have the expected form.',
  'Ungültiger Name der Pfad-Regel: „{name}". Erlaubt sind a-z, 0-9 und _.': 'Invalid path rule name: "{name}". Allowed are a-z, 0-9 and _.',
  'Die Pfad-Regel „{name}“ steht doppelt.':
    'The path rule “{name}” appears twice.',
  'Die Pfad-Regel „{name}" hat keinen Pfad. Ohne Pfad greift sie nie.': 'The path rule "{name}" has no path. Without a path it never applies.',
  'Ungültiger Pfad in „{name}": {path}. Er muss mit / beginnen und darf weder Leerzeichen noch #, Anführungszeichen oder \\ enthalten.':
    'Invalid path in "{name}": {path}. It must start with / and must not contain spaces, #, quotation marks or \\.',
  'Zu viele Pfade in „{name}": {count}. In eine Zeile von HAProxy passen {max}.':
    'Too many paths in "{name}": {count}. One HAProxy line holds {max}.',
  'Zu viele Domains in einem Ziel: {count}. In eine Zeile von HAProxy passen {max}. Legen Sie für die übrigen ein zweites Ziel an.':
    'Too many domains in one target: {count}. One HAProxy line holds {max}. Create a second target for the rest.',
  'Zu viele Absenderadressen: {count}. In eine Zeile von HAProxy passen {max}. Fassen Sie sie zu Netzen zusammen.':
    'Too many source addresses: {count}. One HAProxy line holds {max}. Combine them into networks.',
  'Der Pfad {path} steht in zwei Regeln.': 'The path {path} appears in two rules.',
  'Die Pfad-Regeln „{first}“ und „{second}“ nehmen einander Pfade weg. Legen Sie für einen der Pfade eine eigene Regel an.':
    'The path rules "{first}" and "{second}" take paths from each other. Add a separate rule for one of the paths.',

  'Mindestens ein Ziel der Pfad-Regel „{route}" wird benötigt.': 'At least one target of the path rule "{route}" is required.',
  'Ungültiger Servername: {name}': 'Invalid server name: {name}',
  'Der Servername {name} steht doppelt.':
    'The server name {name} appears twice.',
  'Ungültiges Ziel: {target}. Erwartet wird Adresse und Port, etwa 10.0.0.5:8080.':
    'Invalid target: {target}. Expected an address and port, such as 10.0.0.5:8080.',
  'Ungültiges Ziel der Pfad-Regel „{route}": {target}. Erwartet wird host:port.': 'Invalid target of the path rule "{route}": {target}. Expected host:port.',
  'Das Passwort der Sperre braucht mindestens {min} Zeichen.': 'The lock password needs at least {min} characters.',
  'Das Passwort der Sperre darf höchstens {max} Zeichen lang sein.': 'The lock password may be at most {max} characters long.',
  'Das Passwort der Sperre darf keine Steuerzeichen enthalten.': 'The lock password must not contain control characters.',
  'Für die Passwortsperre von "{id}" ist kein Passwort gesetzt.': 'No password is set for the password lock of "{id}".',
  'Eine Zeile darf keinen Zeilenumbruch enthalten.': 'A line must not contain a line break.',
  'Kommentare gehen hier nicht: „{line}“.':
    'Comments are not allowed here: “{line}”.',
  '„{line}“ gehört nicht in die globalen Einstellungen.':
    '“{line}” does not belong in the global settings.',
  'Keine gültige Adresse: {address}. Erwartet wird eine IP oder ein Netz wie 10.0.0.0/8.': 'Not a valid address: {address}. Expected an IP or a network like 10.0.0.0/8.',
  'In {file} fehlt die Zeile "{marker}". Ohne sie ist nicht bestimmbar, wo die globalen Einstellungen stehen.': 'The line "{marker}" is missing in {file}. Without it, there is no way to tell where the global settings are.',
  'In {file} fehlt der Marker "{marker}". Ohne ihn ist nicht bestimmbar, wo der Eintrag hingehört.': 'The marker "{marker}" is missing in {file}. Without it, there is no way to tell where the entry belongs.',
  'Der Name der Gruppe braucht mindestens zwei Zeichen.': 'The group name needs at least two characters.',
  'Der Name der Gruppe ist auf {max} Zeichen begrenzt.': 'The group name is limited to {max} characters.',
  'Der Name darf nur a-z, 0-9, _ und - enthalten und muss mit einem Buchstaben beginnen.': 'The name may only contain a-z, 0-9, _ and - and must start with a letter.',
  '„{name}“ ist der Name einer Seite unter Reverse-Proxy. Bitte einen anderen Namen wählen.': '"{name}" is the name of a page under Reverse proxy. Please choose another name.',
  'In {file} steht kein einziger Marker "# END AUTO … {kind}" und auch nicht die Zeile "{marker}". Ohne eines von beiden ist nicht bestimmbar, an welche Stelle der Datei eine neue Gruppe gehört.': '{file} contains no "# END AUTO … {kind}" marker and no "{marker}" line. Without one of them, there is no way to tell where in the file a new group belongs.',
  'Es gibt in {file} bereits eine Gruppe "{name}".': 'A group "{name}" already exists in {file}.',
  'Die Gruppe "{name}" steht nicht in {file}.': 'The group "{name}" is not in {file}.',
  'In der Gruppe "{name}" stehen noch {count} Einträge: {entries}. Erst dort aufräumen.': 'The group "{name}" still has {count} entries: {entries}. Clean them up first.',
  'Die Gruppe "{name}" lässt sich hier nicht entfernen. Dafür müssen BEGIN- und END-Marker beider Teile dastehen und nichts als Leerzeilen dazwischen — sonst ist nicht bestimmbar, was zu ihr gehört und was zum Block darüber.': 'The group "{name}" cannot be removed here. For that, the BEGIN and END markers of both parts must be present with nothing but blank lines between them. Otherwise there is no way to tell what belongs to it and what belongs to the block above.',
  'Diese Kennung ist schon vergeben.':
    'This ID is already taken.',
  'Der Name "{id}" ist in der Konfiguration bereits vergeben ({line}). Die Dienst-ID ist belegt.': 'The name "{id}" is already used in the configuration ({line}). The service ID is taken.',
  'Der Name der Pfad-Regel „{route}“ ist schon vergeben.':
    'The name of the path rule “{route}” is already taken.',

  'Die Domain {domain} wird bereits von "{id}" bedient.': 'The domain {domain} is already served by "{id}".',
  'Tragen Sie mindestens eine Adresse ein, die hineindarf. Ohne Adresse käme niemand durch.':
    'Enter at least one address that may get in. Without an address nobody would get through.',
  'Eine gemeinsame Liste der Admin-IPs gibt es nicht mehr. Die erlaubten Adressen stehen je Ziel in allowedIps.':
    'There is no shared list of admin IPs any more. The allowed addresses are set per target in allowedIps.',
  'In {file} gibt es keine vollständige Gruppe "{name}". Erwartet werden "{services}" und "{backends}", jeweils genau einmal.': 'There is no complete group "{name}" in {file}. Expected "{services}" and "{backends}", each exactly once.',
  'Für "{id}" ist noch kein Passwort gesetzt. Eine Passwortsperre braucht eins.': 'No password is set for "{id}" yet. A password lock needs one.',
  '"{id}" lässt sich nicht bearbeiten: der Eintrag enthält Einstellungen, die dieses Formular nicht abbildet.': '"{id}" cannot be edited: the entry contains settings this form does not cover.',
  'Aus der Hetzner-Konsole: im Projekt der Zone unter Sicherheit, API-Tokens. Mit Lese- und Schreibrecht.': 'From the Hetzner console: in the project of the zone under Security, API tokens. With read and write access.',
  'Der Token gilt für alle Zonen seines Projekts.': 'The token applies to all zones of its project.',
  'Ein Token mit der Berechtigung „Zone · DNS · Bearbeiten" auf den betreffenden Zonen. Nicht der Global API Key.': 'A token with the permission "Zone · DNS · Edit" on the zones in question. Not the Global API Key.',
  'Der Token wird für jede Zone in diesem Konto benutzt. Eine neue Domain braucht danach nichts mehr.': 'The token is used for every zone in this account. A new domain needs nothing more after that.',
  // RFC 2136 und Infoblox: die Felder aus `DNS_PROVIDERS`
  'Als Name oder IP-Adresse. Nur der primäre Nameserver einer Zone nimmt Änderungen an.':
    'As a name or IP address. Only the primary name server of a zone accepts changes.',
  'Name des TSIG-Schlüssels': 'Name of the TSIG key',
  'Wie er in der Konfiguration des Nameservers steht, etwa in key "strix" { … }.':
    'As it appears in the configuration of the name server, for example in key "strix" { … }.',
  'Verfahren': 'Algorithm',
  'Geheimnis': 'Secret',
  'Der Wert hinter secret, als Base64. Schlüssel und Geheimnis erzeugt tsig-keygen auf dem Nameserver.':
    'The value after secret, as Base64. tsig-keygen on the name server creates key and secret.',
  'BIND und andere Nameserver, die Änderungen mit einem TSIG-Schlüssel annehmen.':
    'BIND and other name servers that accept changes with a TSIG key.',
  'Appliance': 'Appliance',
  'Name des Grid Masters, ohne https://. Das Zertifikat der Appliance muss auf diesen Namen ausgestellt sein.':
    'Name of the grid master, without https://. The certificate of the appliance must be issued for this name.',
  'Ein Konto mit API-Zugang und Schreibrecht auf die Zonen.': 'An account with API access and write permission for the zones.',
  'DNS-View': 'DNS view',
  'WAPI-Fassung': 'WAPI version',
  'CA-Zertifikat': 'CA certificate',
  'Über die WAPI der Appliance, mit einem Benutzer für alle Zonen seiner View.':
    'Through the WAPI of the appliance, with one user for all zones of its view.',
  'Das Feld {name} gehört nicht zu {provider}.': 'The field {name} does not belong to {provider}.',
  'Der Wert für {name} enthält ein Zeichen, das dort nicht vorkommt. Erlaubt sind Buchstaben, Ziffern und . _ ~ + / = : @ -':
    'The value for {name} contains a character that does not belong there. Allowed are letters, digits and . _ ~ + / = : @ -',
  'API-Token wird benötigt.': 'API token is required.',
  '{field} wird benötigt.': '{field} is required.',
  'Über dieses Ziel ist die Oberfläche von Strix erreichbar ({url}). Es lässt sich nicht entfernen. Wer die Adresse ändern will, ändert sie unter Allgemein. Danach lässt sich dieses Ziel entfernen.': 'The Strix interface is reachable through this target ({url}). It cannot be removed. To change the address, change it under General. After that, this target can be removed.',
  'Über dieses Ziel ist die Oberfläche von Strix erreichbar ({url}). Die Domain {host} muss deshalb bei diesem Ziel bleiben. Wer die Adresse ändern will, ändert sie unter Allgemein. Danach lässt sich die Domain ändern.': 'The Strix interface is reachable through this target ({url}). The domain {host} must therefore stay with this target. To change the address, change it under General. After that, the domain can be changed.',
  'In dieser Gruppe liegt das Ziel, über das die Oberfläche von Strix erreichbar ist ({url}). Sie lässt sich nicht entfernen. Wer die Adresse ändern will, ändert sie unter Allgemein. Danach lässt sich die Gruppe entfernen.': 'This group holds the target through which the Strix interface is reachable ({url}). It cannot be removed. To change the address, change it under General. After that, the group can be removed.',
  'nichts gesetzt': 'nothing set',
  'DNS-Einträge entfernen': 'Remove DNS records',
  '[fehler]': '[error]',
  '[läuft]': '[running]',
  // app/api/geoip/**
  "Der Schalter für das selbsttätige Erneuern kennt nur an und aus.": "The automatic refresh switch only knows on and off.",
  "Der Abruf ist gescheitert.": "The download failed.",
  // Zertifikate: hochladen, eigener ACME-Server, eigener DNS-Server
  "Unbekannte Zertifikatsdatei.": "Unknown certificate file.",
  "Zertifikat und Schlüssel sind zusammen größer als 100 KB. Das ist keine Kette mehr.": "Certificate and key together are larger than 100 KB. That is no longer a chain.",
  "Im Feld für das Zertifikat steht kein PEM-Zertifikat. Erwartet wird ein Text, der mit -----BEGIN CERTIFICATE----- beginnt.": "The certificate field contains no PEM certificate. Expected is a text that starts with -----BEGIN CERTIFICATE-----.",
  "Es fehlt der private Schlüssel. Erwartet wird ein Text, der mit -----BEGIN PRIVATE KEY----- oder ähnlich beginnt.": "The private key is missing. Expected is a text that starts with -----BEGIN PRIVATE KEY----- or similar.",
  "Es steht mehr als ein privater Schlüssel da. Bitte nur den Schlüssel zu diesem Zertifikat.": "There is more than one private key. Please provide only the key for this certificate.",
  "Der private Schlüssel ist mit einem Passwort verschlüsselt. HAProxy kann ihn so nicht laden. Bitte laden Sie ihn unverschlüsselt hoch.": "The private key is encrypted with a password. HAProxy cannot load it like that. Please upload it unencrypted.",
  "Das Zertifikat lässt sich nicht lesen. Ist der Text vollständig kopiert?": "The certificate cannot be read. Was the text copied completely?",
  "Der private Schlüssel lässt sich nicht lesen. Ist der Text vollständig kopiert?": "The private key cannot be read. Was the text copied completely?",
  "Der private Schlüssel gehört zu keinem der Zertifikate.": "The private key belongs to none of the certificates.",
  "Die Kette passt nicht: das Zertifikat nach dem der Domain hat es nicht ausgestellt. Erwartet wird zuerst das Zertifikat, dann das Zwischenzertifikat, das es ausgestellt hat.": "The chain does not match: the certificate after the domain's certificate did not issue it. Expected is the certificate first, then the intermediate certificate that issued it.",
  "Das Zertifikat ist seit dem {date} abgelaufen.": "The certificate expired on {date}.",
  "Das Zertifikat gilt erst ab dem {date}.": "The certificate is only valid from {date}.",
  "Das Zertifikat nennt keinen Domainnamen. Für eine IP-Adresse allein taugt es hier nicht.": "The certificate names no domain. A certificate for an IP address alone does not work here.",
  "\"{domain}\" im Zertifikat ist kein Domainname, den Strix einem Ziel zuordnen kann.": "\"{domain}\" in the certificate is not a domain name Strix can assign to a target.",
  "Diese Installation stellt keine Zertifikate selbst aus, und für {domains} ist keins hochgeladen. Laden Sie es zuerst unter Zertifikate hoch.": "This installation does not issue certificates itself, and none is uploaded for {domains}. Upload it first under Certificates.",
  "Hochgeladenes Zertifikat bleibt stehen": "Uploaded certificate is kept",
  "HAProxy nimmt die Zertifikate so nicht an. Es wurde nichts geändert: {detail}": "HAProxy does not accept the certificates like this. Nothing was changed: {detail}",
  "HAProxy ließ sich nicht neu laden. Der vorherige Stand ist zurückgespielt: {detail}": "HAProxy could not be reloaded. The previous state is restored: {detail}",
  "Das Zertifikat {file} ist kein hochgeladenes. Ersetzt werden können nur hochgeladene.": "The certificate {file} is not an uploaded one. Only uploaded certificates can be replaced.",
  'Für diese Domain gibt es schon ein hochgeladenes Zertifikat. Ersetzen Sie es in der Liste.':
    'There is already an uploaded certificate for this domain. Replace it in the list.',
  "Das neue Zertifikat deckt nicht ab, was das bisherige für diese Ziele abgedeckt hat: {list}.": "The new certificate does not cover what the previous one covered for these targets: {list}.",
  "Das Zertifikat ließ sich nicht ablegen: {detail}": "The certificate could not be stored: {detail}",
  "Das Zertifikat ließ sich nicht einsetzen: {detail}": "The certificate could not be installed: {detail}",
  "Das Zertifikat wird noch gebraucht: {list}. Entfernen Sie zuerst die Ziele oder laden Sie ein anderes Zertifikat für sie hoch.": "The certificate is still needed: {list}. Remove the targets first or upload another certificate for them.",
  "Das Zertifikat ließ sich nicht entfernen: {detail}": "The certificate could not be removed: {detail}",
  // Zertifizierungsstellen für die Prüfung der Ziele (lib/haproxy/backend-ca.ts, ca-actions.ts, provision.ts)
  'Der Name darf nur Kleinbuchstaben, Ziffern und Bindestriche enthalten, höchstens 40 Zeichen, und beginnt und endet mit einem Buchstaben oder einer Ziffer.':
    'The name may only contain lowercase letters, digits and hyphens, up to 40 characters, and starts and ends with a letter or digit.',
  'Die Datei ist größer als 300 KB. Hinterlegen Sie nur die Zertifizierungsstelle, die Ihre Ziele ausstellt, mit ihren Zwischenstellen.':
    'The file is larger than 300 KB. Add only the certificate authority that issues your targets, with its intermediates.',
  'Hier steht ein privater Schlüssel. Hinterlegt wird nur das Zertifikat der Zertifizierungsstelle, ihr Schlüssel gehört nicht auf diesen Server.':
    'This contains a private key. Only the certificate of the certificate authority is added, its key does not belong on this server.',
  'Hier steht kein PEM-Zertifikat. Erwartet wird ein Text, der mit -----BEGIN CERTIFICATE----- beginnt.':
    'This contains no PEM certificate. Expected is a text that starts with -----BEGIN CERTIFICATE-----.',
  '„{subject}" ist das Zertifikat eines Servers und keine Zertifizierungsstelle. Hinterlegen Sie das Zertifikat der Stelle, die es ausgestellt hat ({issuer}).':
    '"{subject}" is the certificate of a server and not a certificate authority. Add the certificate of the authority that issued it ({issuer}).',
  'Das Zertifikat ist seit dem {date} abgelaufen. HAProxy lehnte damit jedes Ziel ab.':
    'The certificate expired on {date}. HAProxy would reject every target with it.',
  '„{subject}" in der Datei ist seit dem {date} abgelaufen. Nehmen Sie es heraus: HAProxy bestätigt damit kein Ziel.':
    '"{subject}" in the file expired on {date}. Take it out: HAProxy confirms no target with it.',
  '„{subject}" ist ein selbst signiertes Zertifikat eines Servers. HAProxy nimmt damit genau dieses Zertifikat an, kein anderes.':
    '"{subject}" is a self-signed certificate of a server. With it HAProxy accepts exactly this certificate, no other.',
  'Der Ordner der Zertifizierungsstellen ist nicht lesbar.': 'The folder of the certificate authorities is not readable.',
  'Der Ordner der Zertifizierungsstellen ({dir}) ist nicht lesbar.': 'The folder of the certificate authorities ({dir}) is not readable.',
  'Unter dem Namen {name} gibt es schon eine Zertifizierungsstelle. Ersetzen Sie sie in der Liste.':
    'There is already a certificate authority named {name}. Replace it in the list.',
  'Eine Zertifizierungsstelle mit dem Namen {name} ist nicht hinterlegt.': 'No certificate authority is added under the name {name}.',
  'Die Zertifizierungsstelle ließ sich nicht ablegen: {detail}': 'The certificate authority could not be stored: {detail}',
  'Die bisherige Datei ließ sich nicht sichern. Es wurde nichts geändert: {detail}':
    'The previous file could not be saved. Nothing was changed: {detail}',
  'Die Zertifizierungsstelle ließ sich nicht einsetzen: {detail}': 'The certificate authority could not be installed: {detail}',
  'Die Zertifizierungsstelle {name} wird noch benutzt: {list}. Stellen Sie diese Ziele zuerst auf eine andere Prüfung um.':
    'The certificate authority {name} is still in use: {list}. Switch these targets to another verification first.',
  'Die Zertifizierungsstelle {name} steht noch in {file}, in einer Zeile, die Strix nicht geschrieben hat.':
    'The certificate authority {name} is still referenced in {file}, in a line Strix did not write.',
  'Die Zertifizierungsstelle ließ sich nicht entfernen: {detail}': 'The certificate authority could not be removed: {detail}',
  "Das Zertifikat für {domain} wird noch gebraucht: {list}. Es bleibt stehen, solange ein Ziel darunter liegt.": "The certificate for {domain} is still needed: {list}. It stays as long as a target lies beneath it.",
  // Fehlerseiten: Art der Seiten, eigene HTML-Datei (app/(app)/reverse-proxy/fehlerseiten, lib/haproxy/page-design.ts, design-pages.ts)
  'Standard': 'Standard',
  'Die Fehlerseite von Strix, hell oder dunkel nach dem Gerät des Besuchers.':
    "Strix's error page, light or dark depending on the visitor's device.",
  'Selbst gestalten': 'Custom design',
  'Die Seite von Strix mit eigenen Farben, Logo und Texten.': "Strix's page with your own colors, logo and texts.",
  'Eigene HTML-Datei': 'Own HTML file',
  'Ihre Datei, unverändert für alle Fehlerseiten.': 'Your file, unchanged for all error pages.',
  'Vorlage einsetzen?': 'Insert template?',
  'Das HTML wird durch die Vorlage von Strix ersetzt. Gespeichert ist damit noch nichts.':
    'The HTML is replaced by the template from Strix. Nothing is saved yet.',
  'Einsetzen': 'Insert',
  'Art, Farben, Logo, Schriftzug, Fußzeile, Sprache, alle Texte und die eigene HTML-Datei gehen auf die Vorgabe zurück. Danach schreibt Strix die Seiten neu und lädt HAProxy neu.':
    'Type, colors, logo, name, footer, language, all texts and your own HTML file return to the defaults. Strix then rewrites the pages and reloads HAProxy.',
  'Art der Seiten': 'Page type',
  'Gilt für alle Fehlerseiten.': 'Applies to all error pages.',
  'Die Datei geht unverändert hinaus, für jeden Fehler dieselbe. Strix setzt nichts ein und legt keinen Rahmen darum. CSS steht in einem <style> der Datei. Bilder und Schriften von anderen Adressen lädt der Browser des Besuchers nach.':
    "The file is delivered unchanged, the same one for every error. Strix inserts nothing and adds no wrapper. CSS goes into a <style> in the file. The visitor's browser loads images and fonts from other addresses itself.",
  'Eine Datei für jeden Status, so wie sie hier steht.': 'One file for every status, exactly as it is here.',
  'Vorlage einsetzen': 'Insert template',
  'Die Passwortabfrage behält das Design von Strix.': 'The password prompt keeps the design from Strix.',
  'Als Fehlerseite hätte die Datei {bytes} Bytes, HAProxy lädt höchstens {max}. Kürzen Sie das HTML.':
    'As an error page, the file would have {bytes} bytes, HAProxy loads at most {max}. Shorten the HTML.',
  '{name} hat {bytes} Bytes. Eine ganze Seite darf höchstens {max} Bytes haben.':
    '{name} has {bytes} bytes. A whole page may have at most {max} bytes.',
  'Die eigene HTML-Datei ist ungültig.': 'The custom HTML file is invalid.',
  'Das HTML': 'The HTML',
  'Das HTML ist leer. Geben Sie die ganze Seite ein oder wählen Sie eine andere Art.':
    'The HTML is empty. Enter the whole page or choose another type.',
  'Die Eingabe ist zu groß. Jede Seite darf samt Logo oder eigenem HTML höchstens {max} Bytes haben.':
    'The input is too large. Each page, including the logo or your own HTML, may have at most {max} bytes.',
  'Die Art der Fehlerseiten ist unbekannt.': 'The type of error pages is unknown.',
  'Farbschema des Besuchers': "Visitor's color scheme",
  'Hell': 'Light',
  'Dunkel': 'Dark',
  'Die Gruppe {scope} gehört der Oberfläche von Strix. Weitere Ziele und Weiterleitungen kommen in eine andere Gruppe.':
    'The group {scope} belongs to the Strix web interface. Put other targets and forwards into another group.',
  // HTTPS zum Ziel
  'Unbekannte Angabe, wie das Ziel angesprochen wird. Erlaubt sind off, insecure, verify und ca: mit dem Namen einer hinterlegten Zertifizierungsstelle.':
    'Unknown setting for how the target is addressed. Allowed are off, insecure, verify and ca: with the name of an added certificate authority.',
  'Die Zertifizierungsstelle {name} ist nicht hinterlegt. Hinterlegen Sie sie unter Zertifikate, Reiter Zertifizierungsstellen, oder wählen Sie eine andere.':
    'The certificate authority {name} is not added. Add it under Certificates, tab Certificate authorities, or pick another one.',
  'Eine Weiterleitung hat kein HTTPS zum Ziel.':
    'A redirect has no HTTPS to the target.',
  'Unbekannte Angabe, wie die Ziele der Pfad-Regel „{name}" angesprochen werden.':
    'Unknown setting for how the targets of the path rule "{name}" are addressed.',
  'Das Zertifikat des Ziels gegen die CAs des Systems zu prüfen braucht HAProxy 2.6 oder neuer. Hier läuft {version}. HTTPS ohne Prüfung geht dort.':
    'Verifying the target certificate against the system CAs needs HAProxy 2.6 or newer. This one runs {version}. HTTPS without verification works there.',

  // lib/haproxy/base-config-diff.ts, Route /api/haproxy/base-config
  'Schaltet HTTP/3 auch dann frei, wenn die TLS-Bibliothek von HAProxy keine QUIC-Schnittstelle hat. Ohne die Zeile bleiben die quic-Listener dann aus. Wo die Bibliothek QUIC kann, ist die Zeile wirkungslos.':
    'Enables HTTP/3 even when the TLS library of HAProxy has no QUIC interface. Without this line the quic listeners stay off in that case. Where the library supports QUIC, the line has no effect.',
  'Sperrt HAProxy nach dem Start in dieses Verzeichnis ein. Ein Fehler in HAProxy erreicht den Rest des Dateisystems dann nicht.':
    'Locks HAProxy into this directory after startup. A flaw in HAProxy then cannot reach the rest of the file system.',
  'Über diesen Socket liest Strix, ob die Ziele antworten.': 'Strix reads through this socket whether the targets respond.',
  'Wie lange eine Verbindung zum Socket ohne Befehl offen bleibt.': 'How long a connection to the socket stays open without a command.',
  'HAProxy gibt nach dem Start die Rechte von root ab und läuft als dieser Benutzer und diese Gruppe.':
    'After startup HAProxy drops root privileges and runs as this user and group.',
  'Verzeichnis für relative Pfade zu CAs und Zertifikaten.': 'Directory for relative paths to CAs and certificates.',
  'Verfahren für TLS 1.2: nur solche mit Forward Secrecy und AEAD.': 'Ciphers for TLS 1.2: only those with forward secrecy and AEAD.',
  'Verfahren für TLS 1.3.': 'Cipher suites for TLS 1.3.',
  'TLS ab Version 1.2. no-tls-tickets schaltet Sitzungstickets ab, deren Schlüssel sonst über viele Verbindungen gleich bliebe. Mit prefer-client-ciphers wählt das Gerät des Besuchers das Verfahren, mit dem es am schnellsten ist.':
    'TLS from version 1.2. no-tls-tickets turns off session tickets, whose key would otherwise stay the same across many connections. With prefer-client-ciphers the visitor’s device picks the cipher it handles fastest.',
  'Die Abschnitte schreiben in das Log, das in global steht.': 'The sections write to the log defined in global.',
  'HAProxy liest HTTP. Ohne das gibt es keine Weichen nach Domain, keine Kopfzeilen und keine Sperren.':
    'HAProxy reads HTTP. Without it there is no routing by domain, no headers and no locks.',
  'Eine ausführliche Logzeile je Anfrage. Logs und Statistik in Strix lesen dieses Format.':
    'A detailed log line per request. Logs and statistics in Strix read this format.',
  'Verbindungen ohne Anfrage, etwa von Port-Scans, kommen nicht ins Log.': 'Connections without a request, such as port scans, are not logged.',
  'Wie lange HAProxy auf den Verbindungsaufbau zum Ziel wartet.': 'How long HAProxy waits for the connection to the target.',
  'Wie lange eine Verbindung offen bleibt, über die der Besucher nichts schickt.': 'How long a connection stays open while the visitor sends nothing.',
  'Wie lange HAProxy auf eine Antwort des Ziels wartet.': 'How long HAProxy waits for a response from the target.',
  'Bis dahin muss eine Anfrage vollständig angekommen sein. Schützt vor Anfragen, die absichtlich langsam tröpfeln.':
    'A request must arrive completely within this time. Protects against requests that trickle in slowly on purpose.',
  'Wie lange eine Verbindung zwischen zwei Anfragen offen bleibt.': 'How long a connection stays open between two requests.',
  'Wie lange eine Anfrage wartet, wenn alle Ziele ausgelastet sind.': 'How long a request waits when all targets are busy.',
  'Erkennt die Prüfanfragen von Let’s Encrypt.':
    'Recognises the check requests from Let’s Encrypt.',
  'Leitet alles außer der Prüfung für Zertifikate auf HTTPS um.':
    'Redirects everything except the certificate check to HTTPS.',
  'Gibt die Prüfung für Zertifikate an Strix weiter.':
    'Passes the certificate check on to Strix.',
  'Sagt dem Browser, dass HTTP/3 auf Port 443 bereitsteht.': 'Tells the browser that HTTP/3 is available on port 443.',
  'Unbekannte Domains bekommen die Fehlerseite 404.': 'Unknown domains get the 404 error page.',
  'HAProxy läuft im Container im Vordergrund. Das Abbild startet es mit -db, das hebt die Zeile auf. Strix schreibt sie deshalb nicht.':
    'HAProxy runs in the foreground in the container. The image starts it with -db, which overrides this line. Strix therefore does not write it.',
  'Die Fehlerseite von Strix für diesen Status. Die Datei legt Strix beim Start an.': 'The Strix error page for this status. Strix creates the file at startup.',
  'HTTP/3 über QUIC auf Port 443.': 'HTTP/3 over QUIC on port 443.',
  'Nimmt HTTP an, für die Umleitung auf HTTPS und die Prüfung für Zertifikate.':
    'Accepts HTTP for the redirect to HTTPS and the certificate check.',
  'HTTPS mit allen Zertifikaten aus dem Verzeichnis. strict-sni: ohne passendes Zertifikat kommt keine Verbindung zustande, statt dass ein fremder Name das Zertifikat einer anderen Domain sieht.':
    'HTTPS with all certificates from the directory. strict-sni: without a matching certificate no connection is made, instead of an unknown name seeing the certificate of another domain.',
  'Die Abweichung „{id}" gibt es in der Konfiguration nicht mehr. Bitte die Seite neu laden.':
    'The difference “{id}” no longer exists in the configuration. Please reload the page.',
  'Zeilen, die es nur in dieser Datei gibt, werden nicht angefasst: {line}': 'Lines that exist only in this file are left untouched: {line}',
  'Es wurde keine Abweichung ausgewählt.': 'No difference was selected.',
  'Es wurde kein Zertifikat angegeben.': 'No certificate was given.',
  'Das Zertifikat für {domain} ist ausgestellt und erneuert sich selbst.':
    'The certificate for {domain} is issued and renews itself.',
  'Kein Ländercode: {code}. Erwartet werden zwei Buchstaben wie DE.':
    'Not a country code: {code}. Expected are two letters like DE.',
  'Das Land {code} steht doppelt in der Liste.':
    'The country {code} is in the list twice.',
  'Unbekannter Zeitraum für die Ratenbegrenzung: {period}.':
    'Unknown period for the rate limit: {period}.',
  'Die Ratenbegrenzung braucht eine ganze Zahl von {min} bis {max} Anfragen.':
    'The rate limit needs a whole number from {min} to {max} requests.',
  'In {file} war keine Stelle für den Zugriffsschutz zu finden: gesucht wird die letzte bind-Zeile des Frontends mit "{marker}".':
    'No place for the access protection was found in {file}: it goes after the last bind line of the frontend with "{marker}".',
  'Der Block "{marker}" in {file} steht nicht so da, wie Strix ihn schreibt. Er wird deshalb nicht überschrieben. Erst in der Datei auf den Stand von Strix bringen oder entfernen.':
    'The "{marker}" block in {file} is not the way Strix writes it, so it is not overwritten. First bring it in line with Strix in the file or remove it.',
  'Ihre Adresse {ip} fällt unter die Sperre {network}. Damit wäre auch diese Oberfläche für Sie nicht mehr erreichbar.':
    'Your address {ip} falls under the block {network}. This interface would no longer be reachable for you either.',
  'Ihre Adresse {ip} liegt im gesperrten Land {country}. Damit wäre auch diese Oberfläche für Sie nicht mehr erreichbar.':
    'Your address {ip} is in the blocked country {country}. This interface would no longer be reachable for you either.',
  'Die GeoIP-Tabelle kennt diese Länder nicht: {codes}.':
    'The GeoIP table does not know these countries: {codes}.',

  // Eine ältere Fassung zurückholen
  "Fassung nicht gespeichert": "Version not saved",
  "Der Stand fehlt unter HAProxy, Fassungen. Der Grund steht im Log von Strix.": "The state is missing under HAProxy, Versions. The reason is in the Strix log.",
  "Diese Fassung ist der heutige Stand. Es gibt nichts zurückzuholen.": "This version is the current state. There is nothing to restore.",
  "Diese Fassung gibt es nicht mehr. Strix behält die letzten {count}.": "This version no longer exists. Strix keeps the last {count}.",
  "Diese Fassung lässt sich nicht entschlüsseln. Sie wurde mit einem anderen Schlüssel gespeichert.": "This version cannot be decrypted. It was saved with a different key.",
  "Mit dieser Fassung wäre die Oberfläche von Strix nicht mehr erreichbar ({url}): das Ziel {id} fehlt darin oder zeigt woanders hin. Es wurde nichts geändert.": "With this version the Strix interface would no longer be reachable ({url}): the target {id} is missing from it or points somewhere else. Nothing was changed.",
  "Diese Fassung braucht ein Zertifikat, das es nicht mehr gibt: {files}. Legen Sie es unter Zertifikate wieder an und holen Sie die Fassung danach zurück. Es wurde nichts geändert.": "This version needs a certificate that no longer exists: {files}. Add it again under Certificates, then restore the version. Nothing was changed.",
  "Diese Fassung braucht eine Zertifizierungsstelle, die nicht mehr hinterlegt ist: {files}. Hinterlegen Sie sie unter Zertifikate, Reiter Zertifizierungsstellen, und holen Sie die Fassung danach zurück. Es wurde nichts geändert.": "This version needs a certificate authority that is no longer stored: {files}. Add it under Certificates, tab Certificate authorities, then restore the version. Nothing was changed.",
  "Diese Fassung braucht eine Fehlerseite, die es nicht mehr gibt: {files}. Es wurde nichts geändert.": "This version needs an error page that no longer exists: {files}. Nothing was changed.",
  "Diese Fassung braucht eine Datei in /etc/haproxy, die es nicht mehr gibt: {files}. Es wurde nichts geändert.": "This version needs a file in /etc/haproxy that no longer exists: {files}. Nothing was changed.",
  "Mit dieser Fassung kämen Domains zurück, für die es kein gültiges Zertifikat mehr gibt: {domains}. Stellen Sie es unter Zertifikate aus und holen Sie die Fassung danach zurück. Es wurde nichts geändert.": "This version would bring back domains that no longer have a valid certificate: {domains}. Issue it under Certificates, then restore the version. Nothing was changed.",

  // Grundkonfiguration
  'Wie lange eine offene Verbindung ohne Daten bleibt, etwa ein WebSocket. Ohne die Zeile gelten die kurzen Fristen darüber.':
    'How long an open connection stays without data, for example a WebSocket. Without this line the short limits above apply.',
  'Räumt Verbindungen ab, deren Gegenstelle ohne Abschied verschwunden ist.': 'Clears connections whose other end vanished without closing.',
  'Fällt ein Server einer Lastverteilung aus, geht die Anfrage an den nächsten.': 'If a server of a load balancer fails, the request goes to the next one.',
  'Lässt sich der Name eines Ziels beim Start nicht auflösen, fehlt nur dieses Ziel. Ohne die Zeile startet HAProxy gar nicht.':
    'If the name of a target cannot be resolved at startup, only this target is missing. Without this line HAProxy does not start at all.',
  'HTTP/3 beim Neuladen': 'HTTP/3 during a reload',
  'HAProxy darf Port 443 auch ohne die Rechte von root öffnen. Nur dann bleiben Verbindungen über HTTP/3 bestehen, wenn HAProxy nach einer Änderung neu lädt. Andere Rechte bekommt es damit nicht.':
    'HAProxy may open port 443 without root privileges. Only then do HTTP/3 connections survive when HAProxy reloads after a change. It gains no other privileges.',
  'Beendet den alten Prozess spätestens nach dieser Zeit. Sonst hält ihn eine offene Verbindung nach jeder Änderung weiter am Leben.':
    'Ends the old process after this time at the latest. Otherwise an open connection keeps it alive after every change.',

  'HTTP/3 freischalten': 'Enable HTTP/3',
  'Abschottung von HAProxy': 'HAProxy isolation',
  'Verfahren für TLS 1.2': 'Ciphers for TLS 1.2',
  'Verfahren für TLS 1.3': 'Ciphers for TLS 1.3',
  'Weitere TLS-Angaben': 'Other TLS options',
  'Ausführliches Log': 'Detailed log',
  'Leere Verbindungen im Log': 'Empty connections in the log',
  'Ausgefallener Server': 'Failed server',
  'Unbekannte Namen beim Start': 'Unknown names at startup',
  'HTTP/3 ankündigen': 'Announce HTTP/3',
  'Fehlt, empfohlen: {value}': 'Missing, recommended: {value}',
  'Alle fehlenden übernehmen': 'Apply all missing',
  'Empfehlungen übernehmen?': 'Apply recommendations?',
  'Unvollständig': 'Incomplete',
  'Fehlt:': 'Missing:',
  'Zu dieser Anfrage gibt es keine Antwort.': 'There is no answer for this request.',
  /* ── Werte der Grundkonfiguration (`lib/haproxy/base-settings.ts`) ── */
  'Die Grundkonfiguration konnte nicht geladen werden.': 'The base configuration could not be loaded.',
  'Sekunden': 'seconds',
  'Minuten': 'minutes',
  'Stunden': 'hours',
  '{count} Sekunde': '{count} second',
  '{count} Sekunden': '{count} seconds',
  'Erlaubt sind {min} bis {max}.': 'Allowed: {min} to {max}.',
  'Grundkonfiguration wirklich anpassen?': 'Really adjust the base configuration?',
  'Diese Werte sind Best Practice und passen für fast jeden Server. Ändern Sie sie nur im dringenden Fall, etwa wenn ein Ziel nachweislich länger zum Antworten braucht. Jede Änderung gilt sofort für alle Websites. Ein falscher Wert kann sie langsam oder unerreichbar machen.':
    'These values are best practice and fit almost every server. Change them only when you really have to, for example when a target demonstrably needs longer to respond. Every change applies to all websites at once. A wrong value can make them slow or unreachable.',
  'Ich weiß, was ich ändere': 'I know what I am changing',
  'Trotzdem anpassen': 'Adjust anyway',
  'Gespeichert. Die Werte gelten ab sofort für alle Ziele.': 'Saved. The values apply to all targets from now on.',
  'Strix richtet HAProxy mit diesen Werten ein. Sie sind auf Sicherheit und Tempo abgestimmt und gelten für jedes Ziel.':
    'Strix sets up HAProxy with these values. They are tuned for security and speed and apply to every target.',
  'Gilt für alle Ziele.': 'Applies to all targets.',
  'Die Empfehlungen sind Best Practice. Ändern Sie nur, was ein konkretes Problem löst.':
    'The recommendations are best practice. Change only what solves a concrete problem.',
  'Einstellung': 'Setting',
  'Empfehlung': 'Recommendation',
  'Wie empfohlen': 'As recommended',
  'Zurück auf {value}': 'Back to {value}',
  'Angepasst, empfohlen: {value}': 'Adjusted, recommended: {value}',
  'Verbindung zum Ziel': 'Connecting to the target',
  'So lange darf der Aufbau der Verbindung dauern.': 'How long setting up the connection may take.',
  'So lange wartet HAProxy auf die Antwort einer Website.': 'How long HAProxy waits for a website to respond.',
  'Stille beim Besucher': 'Silence of the visitor',
  'So lange darf ein Besucher nichts schicken.': 'How long a visitor may send nothing.',
  'Anfrage vollständig': 'Complete request',
  'Bremst Angreifer, die Anfragen absichtlich langsam schicken.': 'Slows down attackers who send requests slowly on purpose.',
  'Pause zwischen zwei Anfragen': 'Pause between two requests',
  'So lange bleibt die Verbindung für die nächste Anfrage offen.': 'How long the connection stays open for the next request.',
  'So lange wartet eine Anfrage, wenn alle Ziele ausgelastet sind.': 'How long a request waits when all targets are busy.',
  'WebSocket, Terminal und Live-Ansicht ohne Daten.': 'WebSocket, terminal and live view without data.',
  'Abgebrochene Verbindungen': 'Dropped connections',
  'Danach räumt HAProxy auf, was ohne Abschied verschwunden ist.': 'After this, HAProxy cleans up what vanished without closing.',
  'Alte Verbindungen nach einer Änderung': 'Old connections after a change',
  'Danach trennt HAProxy, was noch mit den alten Einstellungen läuft.': 'After this, HAProxy closes what still runs with the old settings.',
  'Älteste TLS-Version': 'Oldest TLS version',
  'Mit TLS 1.3 kommen ältere Geräte nicht mehr auf Ihre Websites.': 'With TLS 1.3, older devices can no longer open your websites.',
  'Es wurde nichts geändert.': 'Nothing was changed.',
  'Diese Einstellung gibt es nicht: {key}': 'This setting does not exist: {key}',
  'Als älteste TLS-Version geht TLS 1.2 oder TLS 1.3.': 'The oldest TLS version can be TLS 1.2 or TLS 1.3.',
  'Für {name} sind {min} bis {max} erlaubt.': 'For {name}, {min} to {max} is allowed.',
  'In der Konfiguration fehlt der Abschnitt {section}.': 'The section {section} is missing in the configuration.',
  "Schreibt die Domain jeder Anfrage ins Log. Ohne die Zeile steht dort bei HTTP/1.1 nur der Pfad.": "Writes the domain of every request to the log. Without the line, HTTP/1.1 requests only show the path there.",
  "Domain im Log": "Domain in the log",
};
