/** Angaben am Ziel: Healthcheck, Reserve, Pfade umschreiben, Komprimierung und Länder. */
export const targetOptions: Record<string, string> = {
  '(auf Reserve)': '(on reserve)',
  'Läuft auf Reserve: {targets}. Kein gewöhnliches Ziel antwortet, die Zahlen kommen gerade von der Reserve.':
    'Running on reserve: {targets}. No regular server answers, the figures currently come from the reserve.',
  'Das Ziel weiß nichts davon: Weiterleitungen, Cookies und Links, die es selbst erzeugt, nennen seinen eigenen Pfad. Viele Anwendungen haben dafür eine Einstellung wie „Base URL“.':
    'The target knows nothing about this: redirects, cookies and links it creates itself carry its own path. Many applications have a setting such as “Base URL” for this.',
  'Pfad umgeschrieben': 'Path rewritten',
  'Pfad umschreiben': 'Rewrite path',
  'Das Ziel bekommt einen anderen Pfad, als der Besucher aufruft.':
    'The target gets a different path than the visitor requests.',
  'Gilt nicht für die Pfad-Regeln, die haben ihre eigene Angabe.':
    'Does not apply to the path rules, they have their own setting.',
  'Offene und gesperrte Pfade meinen den Pfad, den der Besucher aufruft, nicht den umgeschriebenen.':
    'Open and locked paths mean the path the visitor requests, not the rewritten one.',
  'Komprimierung': 'Compression',
  'HAProxy packt HTML, CSS, JavaScript, JSON und SVG. Was schon gepackt ankommt, Bilder, Live-Meldungen (Server-Sent Events) und WebSocket bleiben, wie sie sind. Aus lassen, wenn das Ziel selbst packt, der Server kaum Rechenzeit frei hat oder eine Seite Geheimnisse neben Eingaben des Besuchers zeigt: aus der gepackten Größe ließen sie sich erraten (BREACH).':
    'HAProxy compresses HTML, CSS, JavaScript, JSON and SVG. Responses that arrive compressed, images, live messages (server-sent events) and WebSocket stay as they are. Leave it off if the target compresses itself, the server has little CPU time to spare or a page shows secrets next to visitor input: they could be guessed from the compressed size (BREACH).',
  'Textantworten kommen gepackt beim Besucher an.': 'Text responses reach the visitor compressed.',
  'Antworten gehen so hinaus, wie das Ziel sie schickt.': 'Responses go out the way the target sends them.',
  'Das Land ergibt sich aus der Adresse des Besuchers. Wer über ein VPN kommt, zählt zu dessen Land. Die Prüfung für Zertifikate unter /.well-known/acme-challenge/ kommt immer durch: sie kommt aus wechselnden Ländern.':
    'The country follows from the visitor\'s address. Anyone using a VPN counts as from its country. The check for certificates under /.well-known/acme-challenge/ always gets through: it comes from changing countries.',
  'Besucher kommen aus jedem Land durch.': 'Visitors get through from every country.',
  'Diese sperren': 'Block these',
  'Nur diese zulassen': 'Allow only these',
  'Noch kein Land gewählt. So kommt jeder durch.': 'No country selected yet. This way everyone gets through.',
  'Die Länder ließen sich nicht laden.': 'The countries could not be loaded.',
  'Ohne Länder-Tabelle geht keine Regel nach Land. Holen lässt sie sich unter {page}.':
    'Without the country table there is no rule by country. It can be fetched under {page}.',
  'Länder werden geladen…': 'Loading countries…',
  'Private Adressen kommen immer durch, öffentliche ohne bekanntes Land nicht.':
    'Private addresses always get through, public ones without a known country do not.',
  'Private Adressen und solche ohne bekanntes Land kommen durch.':
    'Private addresses and those without a known country get through.',
  'Ihre eigene Adresse {ip} ({country}) käme damit nicht durch.':
    'Your own address {ip} ({country}) would not get through.',
  'Ihre eigene Adresse {ip} käme damit nicht durch: zu ihr ist kein Land bekannt.':
    'Your own address {ip} would not get through: no country is known for it.',
  'Aus, weil die Hauptdomain eine Wildcard ist: {domain} lässt sich nicht aufrufen. Mit einem Host geht es.':
    'Off, because the main domain is a wildcard: {domain} cannot be requested. It works with a host.',
  'Gefragt wird {path} mit dem Host {host}. Antwortet ein Ziel nicht mit {status}, nimmt HAProxy es aus dem Betrieb.':
    'It requests {path} with the host {host}. If a server does not answer with {status}, HAProxy takes it out of service.',
  'Pfad, Host und Statuscodes': 'Path, host and status codes',
  'So, wie ihn das Ziel kennt. Eine Umschreibung gilt für den Healthcheck nicht.':
    'As the target knows it. A rewrite does not apply to the health check.',
  'Host': 'Host',
  'Der Name, mit dem HAProxy anfragt. Leer heißt: die Hauptdomain. Manche Anwendungen antworten nur unter einem bestimmten.':
    'The name HAProxy asks with. Empty means: the main domain. Some applications only answer under a specific one.',
  'Erwartete Statuscodes': 'Expected status codes',
  'Codes und Bereiche mit Komma, etwa 200-399,401. Üblich ist alles unter 500: viele Anwendungen antworten ohne Anmeldung mit 401, 403 oder 404 und laufen trotzdem.':
    'Codes and ranges with commas, such as 200-399,401. Everything below 500 is usual: many applications answer 401, 403 or 404 without signing in and are still running.',
  'Besucher aus anderen Ländern bekommen 403.': 'Visitors from other countries get 403.',
  'Das gilt für jedes Ziel. Weitere Regeln stehen am Ziel.':
    'This applies to every target. Further rules are set at the target.',
  'Reserve': 'Reserve',
  'Bekommt erst dann etwas, wenn keins der Ziele darüber die Prüfung besteht. Bei mehreren nimmt HAProxy die erste, die antwortet. Sobald ein gewöhnliches Ziel wieder antwortet, geht alles dorthin zurück, auch mit Sitzungsbindung.':
    'Only gets something when none of the servers above passes the check. With several, HAProxy takes the first one that answers. As soon as a regular server answers again, everything goes back there, even with session affinity.',
  'Springt ein, wenn kein anderes Ziel antwortet.': 'Steps in when no other server answers.',
  'Adresse der Reserve': 'Address of the reserve',
  'Ohne Prüfung der Ziele merkt HAProxy keinen Ausfall. Die Reserve springt so nie ein.':
    'Without checking the servers, HAProxy does not notice an outage. The reserve then never steps in.',
  'Prüfung einschalten': 'Turn on the check',
  'Anfang entfernen': 'Remove prefix',
  'Anfang ersetzen': 'Replace prefix',
  'Wird zu': 'Becomes',
  '{called} kommt beim Ziel als {sent} an.': '{called} reaches the target as {sent}.',
  'Nur aus {country}': 'Only from {country}',
  'Nicht aus {country}': 'Not from {country}',
  'Nur aus {count} Ländern': 'Only from {count} countries',
  'Nicht aus {count} Ländern': 'Not from {count} countries',
  'Nur Besucher aus diesen Ländern kommen durch: {countries}':
    'Only visitors from these countries get through: {countries}',
  'Besucher aus diesen Ländern werden abgewiesen: {countries}':
    'Visitors from these countries are rejected: {countries}',
  'Komprimiert': 'Compressed',
  'Auf mehrere Ziele verteilen': 'Balance across several servers',
  'Gilt zusätzlich zur Sperre. Keine Ausnahme davon hebt es auf.':
    'Applies in addition to the lock. No exception from it lifts this.',
  'Verbindungen aus anderen Ländern werden abgewiesen.': 'Connections from other countries are rejected.',
  'Verbindungen aus diesen Ländern werden abgewiesen.': 'Connections from these countries are rejected.',
  'Gilt zusätzlich zur Liste der Adressen.': 'Applies in addition to the list of addresses.',
  'Läuft auf Reserve': 'Running on reserve',
  'Kein gewöhnliches Ziel antwortet, alles geht an die Reserve':
    'No regular server answers, everything goes to the reserve',
  'Eine Weiterleitung hat keine Antwort, die sich komprimieren ließe.': 'A redirect has no response that could be compressed.',
  'Eine Weiterleitung schreibt keinen Pfad um.': 'A redirect does not rewrite a path.',
  'Neben einer Reserve braucht es mindestens ein gewöhnliches Ziel, für das sie einspringt.':
    'Next to a reserve there must be at least one regular server it steps in for.',
  'Die Reserve {target} hat kein Gewicht: sie bekommt alles oder nichts.':
    'The reserve {target} has no weight: it gets everything or nothing.',
  'Eine Reserve braucht die Prüfung der Ziele. Ohne sie merkt HAProxy keinen Ausfall, und die Reserve springt nie ein.':
    'A reserve needs the check of the servers. Without it HAProxy does not notice an outage, and the reserve never steps in.',
  'Das ist das letzte zugelassene Land. Ohne es wäre jedes Land zugelassen. Ändern Sie dafür die Regel unter „Zugriff“.':
    'This is the last allowed country. Without it, every country would be allowed. Change the rule under “Access” instead.',
  'Entweder Länder sperren oder nur bestimmte zulassen: beides zugleich geht nicht.':
    'Either block countries or allow only certain ones: both at once is not possible.',
  'Ungültiger Pfad für den Healthcheck: „{path}“. Er beginnt mit / und enthält weder Leerzeichen noch #, Anführungszeichen oder \\.':
    'Invalid path for the health check: “{path}”. It starts with / and contains neither spaces nor #, quotation marks or \\.',
  'Ungültiger Host für den Healthcheck: „{host}“. Erwartet wird ein Name wie app.example.org, ohne https:// und ohne Pfad.':
    'Invalid host for the health check: “{host}”. Expected is a name such as app.example.org, without https:// and without a path.',
  'Ungültige Statuscodes für den Healthcheck: „{status}“. Erwartet werden Codes und Bereiche mit Komma, etwa 200-399,401.':
    'Invalid status codes for the health check: “{status}”. Expected are codes and ranges with commas, such as 200-399,401.',
  'server {name}: das Gewicht entfällt. Von mehreren Reserven nimmt HAProxy die erste, die antwortet.':
    'server {name}: the weight is dropped. Of several reserves, HAProxy takes the first one that answers.',
  'server {name}: die Reserve trägt in Strix keine Marke. Besucher gehen zurück, sobald ein gewöhnliches Ziel wieder antwortet.':
    'server {name}: in Strix the reserve carries no cookie value. Visitors go back as soon as a regular server answers again.',
  'compression offload entfällt: packt das Ziel selbst, reicht Strix es so weiter.':
    'compression offload is dropped: if the target compresses itself, Strix passes it on that way.',
  '„{line}": Strix kennt nur, den Anfang des Pfads wegzunehmen oder zu ersetzen, einmal je Backend und ohne Bedingung.':
    '“{line}": Strix only knows removing or replacing the start of the path, once per backend and without a condition.',
  'Pfad umschreiben: {from} wird zu {to}. Strix nimmt nur ganze Teile des Pfads, {from}xyz bleibt also, wie es ist, und {from} ohne Schrägstrich am Ende zählt mit.':
    'Rewrite path: {from} becomes {to}. Strix only takes whole path segments, so {from}xyz stays as it is, and {from} without a trailing slash counts too.',
  'Komprimierung: Strix packt nur Text wie HTML, CSS, JavaScript und JSON, keine Bilder und Archive.':
    'Compression: Strix only compresses text such as HTML, CSS, JavaScript and JSON, no images or archives.',
  'Komprimierung: welche Arten gepackt werden, legt Strix fest (HTML, CSS, JavaScript, JSON, SVG).':
    'Compression: Strix decides which types are compressed (HTML, CSS, JavaScript, JSON, SVG).',
  'Healthcheck: GET {path} mit dem Host {host}, erwartet wird {status}.':
    'Health check: GET {path} with the host {host}, expecting {status}.',
  'Healthcheck an. Bisher: „{line}". Strix fragt GET {path} mit dem Host {host} und erwartet {status}.':
    'Health check on. So far: “{line}". Strix requests GET {path} with the host {host} and expects {status}.',
  '{target} (Reserve)': '{target} (reserve)',
  '{rule}: eine Reserve an einer Pfad-Regel kennt Strix nicht.':
    '{rule}: Strix does not support a reserve in a path rule.',
  '{rule}: Header, lange Verbindungen und Komprimierung stehen dort anders als am Hauptziel. Strix setzt sie für alle gleich.':
    '{rule}: headers, long connections and compression differ there from the main target. Strix sets them the same for all.',
  'Pfad: {from} wird zu {to}': 'Path: {from} becomes {to}',
  'Ungültiger Pfad zum Umschreiben: „{path}“. Er beginnt mit / und endet ohne, etwa /app. Leerzeichen, %, ? und * gehen nicht.':
    'Invalid path to rewrite: “{path}”. It starts with / and ends without one, such as /app. Spaces, %, ? and * are not possible.',
  'Der Pfad {path} würde durch sich selbst ersetzt.': 'The path {path} would be replaced by itself.',
  'Über dieses Ziel ist die Oberfläche von Strix erreichbar ({url}). Der Pfad lässt sich hier nicht umschreiben.':
    'The Strix interface is reachable through this target ({url}). The path cannot be rewritten here.',
  'Über dieses Ziel ist die Oberfläche von Strix erreichbar ({url}). Pfad, Host und Statuscodes des Healthchecks bleiben hier, wie sie sind.':
    'The Strix interface is reachable through this target ({url}). Path, host and status codes of the health check stay as they are here.',
  'Zu Ihrer Adresse {ip} ist kein Land bekannt. Sind nur bestimmte Länder zugelassen, wäre auch diese Oberfläche für Sie nicht mehr erreichbar.':
    'No country is known for your address {ip}. If only certain countries are allowed, you could no longer reach this interface either.',
  'Ihre Adresse {ip} liegt in {country}, und dieses Land ist nicht zugelassen. Damit wäre auch diese Oberfläche für Sie nicht mehr erreichbar.':
    'Your address {ip} is in {country}, and this country is not allowed. You could no longer reach this interface either.',
  'Für Regeln nach Land fehlt die GeoIP-Tabelle. Sie lässt sich unter „Besucher“, Reiter „Listen und Tabellen“ holen.':
    'The GeoIP table needed for rules by country is missing. It can be fetched under “Visitors”, tab “Lists and tables”.',
  'Land an diesem Ziel gesperrt': 'Country blocked at this target',
  'Kein gewöhnliches Ziel antwortet. Fällt auch die Reserve aus, steht der Eintrag.':
    'No regular server answers. If the reserve fails too, the entry is down.',
  'Reserve eingesprungen': 'Reserve stepped in',
  'Bei zwei Prüfungen in Folge antwortet nur noch die Reserve.': 'In two checks in a row, only the reserve answers.',
  '{name}: läuft auf der Reserve': '{name}: running on the reserve',
  'Die Reserve ist eingesprungen': 'The reserve has stepped in',
  'Von den gewöhnlichen Zielen des Eintrags {id} auf {node} antwortet keins mehr. Alles geht jetzt an die Reserve.':
    'None of the regular servers of the entry {id} on {node} answers any more. Everything now goes to the reserve.',
  'Antworten nicht': 'Not answering',
  'Was zu tun ist: Prüfen, ob der Dienst auf den Zielen läuft und von diesem Server aus erreichbar ist. Sobald eines wieder antwortet, geht von selbst alles dorthin zurück.':
    'What to do: check whether the service on the servers is running and reachable from this server. As soon as one answers again, everything goes back there by itself.',
  'Ein Ziel läuft auf seiner Reserve.': 'One target is running on its reserve.',
  '{count} Ziele laufen auf ihrer Reserve.': '{count} targets are running on their reserve.',
  'Diese Fassung hat Regeln nach Land, und dafür fehlt die GeoIP-Tabelle. Sie lässt sich unter „Besucher“, Reiter „Listen und Tabellen“ holen. Es wurde nichts geändert.':
    'This version has rules by country, and the GeoIP table needed for them is missing. It can be fetched under “Visitors”, tab “Lists and tables”. Nothing was changed.',
};
