# Die Reverse-Proxy-API

`/api/internal/haproxy/**`: alles, was der Dialog unter `/reverse-proxy` kann,
ohne Browser. Für ein Deploy-Skript, eine Pipeline, einen anderen Dienst.

Der größere Teil dieser Datei ist die Anleitung für den **Aufrufer**: was über
HTTP geht und welche Regeln dabei gelten. Der letzte Abschnitt („Für den, der
die Routen ändert") sagt, warum die Routen so gebaut sind. Die Regeln des
Reverse-Proxys selbst stehen in [`reverse-proxy.md`](reverse-proxy.md).

Dasselbe gibt es als MCP-Server für Sprachmodelle (Claude Code, Claude
Desktop, claude.ai): `/api/mcp`, mit denselben Keys und denselben Regeln,
beschrieben in [`mcp.md`](mcp.md).

Zwei Dinge vorweg:

- **Es gibt genau ein HAProxy.** `GET /proxies` liefert eine Liste mit einem
  Eintrag, seine `id` ist `local`. `serverId` gibt es als Parameter und
  als Feld in jeder Antwort; als Parameter ist es **überall weglassbar**, dann
  gilt die lokale Maschine. Ein anderer Wert als `local` gibt `404`.
- **Ein Token hat eines von drei Rechten** (siehe „Rechte“). Für diesen Baum
  reicht „Reverse-Proxy“, für alles andere unter `/api/internal` (Updates,
  Sicherung, Einstellungen, Log, Grundkonfiguration: [`strix-api.md`](strix-api.md))
  braucht es „Alles“. Dazu lässt es sich an Adressen binden.

## Zugang

Ein API-Key, ausgestellt in Strix unter **Reverse-Proxy → API und MCP**
(`/reverse-proxy/api`). Im Reiter „Endpunkte“ (`?bereich=endpunkte`) stehen
auch die fertige Basis-URL zum Kopieren und die Liste der Endpunkte. Verwaltet werden dieselben Token auch unter
`/service-tokens`. Der Klartext erscheint genau einmal, in der Antwort auf
das Anlegen — verloren heißt neu ausstellen, nicht wiederherstellen. Er beginnt
mit `strix_`.

```http
Authorization: Bearer strix_…
```

Ersatzweise `X-Service-Token: strix_…`, falls ein Proxy dazwischen den
Authorization-Header für sich beansprucht.

- **Kein CSRF-Token.** Der schützt einen Browser mit Cookie; hier gibt es
  weder das eine noch das andere.
- **Basis-URL ist die Adresse, unter der Strix erreichbar ist.**
- **20 Fehlversuche je Adresse und Stunde**, danach `429`. Gezählt werden nur
  Fehlversuche, ein Dienst sperrt sich also nicht durch Arbeit selbst aus. Bei
  IPv6 zählt das ganze /64 als eine Adresse.
- Ein zurückgezogenes Token antwortet mit `401`, genau wie ein unbekanntes. Der
  Unterschied hilft nur jemandem, der Token durchprobiert.

### Rechte

Beim Ausstellen gewählt, später änderbar, ohne einen neuen Key auszustellen:

| Recht | Liest | Ändert |
|---|---|---|
| Nur lesen | alles, was die API ausgibt | nichts |
| Reverse-Proxy | `/proxies`, `/services`, `/streams`, `/scopes`, `/runs`, `/certificates`, `/certificate-authorities`, `/target-check` und `/api/internal/dns/zones` | dasselbe, soweit es sich ändern lässt, samt DNS-Eintrag zum Ziel |
| Alles | alles | alles, was die API kann |

Ein Key von vor den Rechten hat „Alles“. Reicht das Recht nicht, antwortet der
Aufruf mit `403` und nennt es:

```json
{ "success": false, "error": "Dieser API-Key darf nur lesen." }
```

Das zählt nicht als Fehlversuch, steht aber im Protokoll
(`service_token_area_rejected`, dieselbe Absage einmal je Stunde). Die globalen
Einstellungen (`/settings`), Fassungen, Log und Statistik gehören nicht zu einem Ziel:
„Reverse-Proxy“ kommt dort nicht heran.

### Herkunft einschränken

Zu jedem Key gehört eine Liste erlaubter Adressen — einzelne IPs oder
CIDR-Bereiche, IPv4 und IPv6. **Leer heißt: von überall.** Steht etwas darin und
die Anfrage kommt von woanders, antwortet der Aufruf mit `403` und nennt die
Adresse, die angekommen ist:

```json
{ "success": false, "error": "Die Adresse 198.51.100.4 ist für dieses Token nicht freigegeben." }
```

Zwei Dinge sind dabei zu wissen, bevor man eine Liste einträgt:

- **Verglichen wird die Adresse, die bei Strix ankommt** (`getClientIP` in
  `lib/audit.ts`): über das eigene HAProxy der **rechteste**
  `X-Forwarded-For`-Eintrag, direkt über den Port von Strix die Gegenstelle der
  Verbindung. Der linkeste Eintrag ist vom Aufrufer frei wählbar; eine Freigabe,
  die sich mit einem Header umgehen lässt, wäre keine. `X-Real-IP` liest Strix
  nie. Daraus folgt eine Bedingung an die globalen HTTPS-Zeilen: sie müssen
  `X-Forwarded-For` setzen (so die Grundkonfiguration) oder anhängen
  (`option forwardfor`). Wenn unklar ist,
  welche Adresse ankommt: einmal aufrufen und auf der Karte unter „Zuletzt
  benutzt" nachsehen.
- **IPv4 und IPv6 sind zwei Einträge.** Eine Freigabe `203.0.113.7` trifft keine
  IPv6-Adresse. Wer hinter einem Dual-Stack-Anschluss sitzt, trägt beide ein —
  sonst hängt der Zugang davon ab, welche Familie der Client gerade wählt.

Eine abgewiesene Adresse zählt als Fehlversuch (siehe die 20 oben) und steht
mit Namen im Aktivitätsprotokoll (`service_token_ip_rejected`).

## Antwortform

Jede Route, immer:

```ts
type ApiResponse<T> =
  | { success: true; data: T }
  | { success: false; error: string };
```

`error` ist ein **deutscher Satz für Menschen** („Die Domain kunde.example wird
bereits von website_kunde bedient."). Er ist zum Anzeigen und Protokollieren
gedacht, nicht zum Auswerten — verzweigt wird über den HTTP-Status:

| Status | Bedeutung |
|---|---|
| `400` | Die Eingabe stimmt nicht (ungültige Domain, unbekanntes Preset, fehlendes Pflichtfeld) |
| `401` | Token fehlt, ist unbekannt oder zurückgezogen |
| `403` | Das Token gilt, aber die Adresse des Aufrufers ist nicht freigegeben, oder sein Recht reicht nicht |
| `404` | Diese Dienst-ID oder diesen Lauf gibt es nicht, oder `serverId` ist nicht `local` |
| `409` | Konflikt in der Konfiguration: ID belegt, Domain gehört einem anderen Eintrag, Eintrag nicht bearbeitbar, Ziel der Oberfläche von Strix (`surface`) |
| `422` | Der `Idempotency-Key` gehört schon zu einem anderen Aufruf |
| `429` | Zu viele Fehlversuche |
| `502` | Die Konfiguration von HAProxy ist nicht lesbar |

## Der Ablauf

Schreiben dauert Minuten: DNS-Eintrag, Zertifikat bei Let's Encrypt,
`haproxy -c`, Reload. Deshalb antwortet keine schreibende Route mit dem
Ergebnis, sondern mit einer **Lauf-ID**.

```
POST /api/internal/haproxy/services      → { runId }
GET  /api/internal/haproxy/runs/<runId>  → { status: "running", phase, steps }
   … alle 2 Sekunden, bis status !== "running"
```

In der Praxis kommen nur `success` und `error` heraus; rechne mit bis zu **fünf
Minuten**, allein die Zertifikatsausstellung darf so lange dauern.

**`status: "error"` heißt nicht, dass nichts passiert ist.** Der Vorgang hat
mehrere Teile, und ein Abbruch im vierten kann einen gesetzten DNS-Eintrag und
ein ausgestelltes Zertifikat hinterlassen haben. Was durchkam, steht in `steps`
— jeder Schritt mit `ok` und Begründung. Zurückgerollt wird auf Verdacht nichts:
das nähme auf einem Reverse-Proxy fremde Domains offline.

Was sich **ohne** Schreibvorgang beantworten lässt, kommt dagegen sofort als
Fehler zurück und landet gar nicht erst in einem Lauf: belegte Dienst-ID, fremde
Domain, fehlende Einrichtung für Zertifikate, Wildcard ohne DNS-Hook. Ein Aufruf, der mit einer
Lauf-ID antwortet und eine Minute später „Dienst-ID bereits vergeben" in die
Historie schreibt, zwänge dich, den Fehlerfall aus einem Protokolltext zu lesen.

### Keine Antwort bekommen: `Idempotency-Key`

Geht die Antwort auf einen schreibenden Aufruf verloren (Zeitüberschreitung, Neustart
der Pipeline), weißt du nicht, ob der Lauf begonnen hat. Schick deshalb jedem
schreibenden Aufruf eine eigene Kennung mit und wiederhole ihn im Zweifel unverändert:

```http
POST /api/internal/haproxy/services
Idempotency-Key: deploy-4711-shop
```

- **Dieselbe Kennung startet nichts ein zweites Mal.** Du bekommst die Antwort des
  ersten Aufrufs, mit derselben `runId` und der Kopfzeile `Idempotency-Replayed: true`.
  Ist der erste noch unterwegs, wartet der zweite auf ihn. Das gilt 24 Stunden, auch
  über einen Neustart von Strix hinweg.
- **1 bis 200 druckbare ASCII-Zeichen ohne Leerzeichen**, frei gewählt, je Vorgang eine
  neue. Sie gilt für genau einen Aufruf deines Keys: mit anderem Pfad oder Rumpf
  kommt `422`. Der Rumpf wird Zeichen für Zeichen verglichen.
- **Nur Gelungenes wird gemerkt.** Nach `400` oder `409` hat nichts begonnen, und
  derselbe Aufruf darf mit derselben Kennung noch einmal versucht werden.
- **`409` mit dem Hinweis auf `/runs`:** Strix wurde genau während des ersten Aufrufs
  beendet. Ob der Vorgang begonnen hat, weiß dann nur die Historie.

Die Kopfzeile gilt für jeden schreibenden Aufruf unter `/api/internal`, auch außerhalb
des Reverse-Proxys. Ohne sie ändert sich nichts.

## Endpunkte

Alle unter `/api/internal/haproxy/`.

| Endpunkt | Was er tut |
|---|---|
| `GET /proxies` | das eine HAProxy: Gruppen, DNS-Hooks, `acmeReady` |
| `GET /services` | Einträge, gefiltert über `?scope=` `?domain=` |
| `POST /services` | anlegen → `{ runId, serviceId }` |
| `POST /services/preview` | eigene Zeilen prüfen, ohne etwas zu ändern. Nur mit „Alles“ |
| `GET /services/<id>` | ein Eintrag, mit `editable` / `removable` / `health` |
| `PATCH /services/<id>` | ändern → `{ runId }` |
| `DELETE /services/<id>` | entfernen → `{ runId }` |
| `GET /streams` | TCP-Weiterleitungen; mit `?port=` stattdessen: ist der Port frei |
| `POST /streams` | anlegen → `{ runId, streamId }` |
| `GET`/`PATCH`/`DELETE /streams/<id>` | einzeln lesen, ändern, entfernen |
| `GET`/`POST`/`PATCH`/`DELETE /portal` | das Captive Portal: Stand mit Freischaltungen, einrichten, ändern, entfernen |
| `GET`/`POST /portal/names` | die Namen der Portalseite für IPv4 und IPv6: nachsehen, einrichten |
| `DELETE /portal/grants` | eine Freischaltung beenden (`{ "id": … }`), ohne `id` alle |
| `GET /runs` | die Historie, gefiltert über `?serviceId=` `?mine=true` |
| `GET /runs/<id>` | Stand des Vorgangs: `status`, `phase`, `steps` |
| `GET /versions` | gespeicherte Fassungen von `haproxy.cfg` |
| `GET /versions/<id>` | eine Fassung und ihr Unterschied zu heute |
| `POST /versions/<id>/restore` | eine Fassung zurückholen → `{ runId }` |
| `GET`/`POST`/`DELETE /scopes` | Gruppen |
| `GET`/`PATCH /settings` | HTTPS-Zeilen, Zugriffsschutz und Schutzregeln |
| `GET /certificates` | was Strix ausgestellt hat, samt „benutzt von" |
| `DELETE /certificates?domain=` | ein übriges ausgestelltes Zertifikat entfernen |
| `POST /certificates/issue` | einen nie ausgestellten Antrag erneut stellen → `{ runId }` |
| `GET`/`POST`/`DELETE /certificate-authorities` | Zertifizierungsstellen für die Prüfung der Ziele: auflisten, hinterlegen oder ersetzen, entfernen |

Grundkonfiguration, Fehlerseiten, Log und Statistik liegen ebenfalls unter
`/api/internal/haproxy/`, beschrieben in [`strix-api.md`](strix-api.md).

### `GET /proxies`

Womit eine Pipeline anfängt: die Gruppen und die Auskunft, ob überhaupt ein
Zertifikat ausgestellt werden kann. Die Antwort ist eine Liste mit genau einem
Eintrag. Eine frische Installation hat keine Gruppe: `scopes` ist dann leer,
und die erste entsteht über `POST /scopes` oder in der Oberfläche.

```ts
type Proxy = {
  id: string;              // immer "local"; die serverId für alle anderen Aufrufe
  name: string;            // STRIX_NODE_NAME oder der Hostname
  host: string;            // "127.0.0.1"
  version: string | null;  // null heißt unbekannt, nicht "nicht installiert"
  acmeReady: boolean;      // false → Anlegen mit Domain scheitert
  dnsHooks: string[];      // eingerichtete DNS-Anbieter für Zertifikate, z. B. ["dns_cf"], dazu "dns_delegation", sobald es einen CNAME-Weg gibt
  scopes: {
    name: string;          // so heißt sie im Aufruf: "KUNDEN"
    slug: string;          // Adressteil in der Oberfläche
    label: string;         // Beschriftung
    complete: boolean;     // false → dort lässt sich nichts einfügen
    removable: boolean;
  }[];
  serviceCount: number;
  streamCount: number;     // TCP-Weiterleitungen, getrennt gezählt
  trialPorts: { port: number; trial: number }[]; // nicht leer: HAProxy läuft zur Probe auf anderen Ports
  error: string | null;    // gesetzt: die Konfiguration ließ sich nicht lesen
};
// data: Proxy[]   (ein Eintrag)
```

`acmeReady: false` schließt nur die Einträge **mit Domain** aus. Eine
TCP-Weiterleitung braucht kein Zertifikat und geht auch dann. Den Ordner für
Zertifikate richtet Strix beim Start selbst ein; `false` heißt, dass das
gescheitert ist.

### `GET /services`

Alle Einträge. Filter: `?scope=` `?domain=` (und `?serverId=`, das nur `local`
kennt). Der Domainfilter vergleicht **exakt** — `kunde.example` findet nicht
`app.kunde.example` und schon gar nicht `fremdekunde.example`.

```ts
type Service = {
  serverId: string;            // "local"
  serverName: string;
  id: string;                  // die Dienst-ID = der Backend-Name
  scope: string | null;        // null: außerhalb aller Marker, von Hand gepflegt
  scopeSlug: string | null;
  domains: string[];           // domains[0] ist die Hauptdomain
  lockedDomains: string[];     // die gesperrten Domains
  allowedIps: string[];                     // Adressen und Netze, die hineindürfen, mit lockMode "ip"
  lockUsers: string[];                      // Kennungen der erlaubten Konten, mit lockMode "users"
  lockGroups: string[];                     // Kennungen der erlaubten Benutzergruppen, dito
  openPaths: string[];                      // Ausnahmen von der Sperre: für jeden offen
  bypassIps: string[];                      // Adressen, die immer durchkommen
  deniedPaths: string[];                    // immer 403, außer für bypassIps
  portalUsers: string[];                    // Konten, deren angemeldete Adressen durchkommen
  portalGroups: string[];                   // ebenso Benutzergruppen
  portalPage: boolean;                      // die Seite des Captive Portals selbst
  // Unter welchen Namen das Ziel den angemeldeten Benutzer bekommt. null: gar nicht.
  userHeaders: { user: string | null; email: string | null; name: string | null; groups: string | null } | null;
  lockMode: "ip" | "password" | "users" | null;   // wie sie gesperrt sind; null ohne gesperrte Domain
  // `weight: null` heißt: es steht KEINE weight-Angabe in der Zeile, es gilt
  // HAProxys Vorgabe. Nicht 1 — wer null als 1 zurückschickt, schreibt eine
  // Zahl in jede Zeile, in der vorher keine stand.
  servers: { name: string; target: string; check: boolean; weight: number | null; backup: boolean }[];   // backup: Reserve
  // Gesetzt: die Domains werden weitergeleitet statt bedient. Dann sind
  // `servers`, `routes` und die Header leer, `tunnel` und `healthcheck` false.
  redirect: { to: string; keepPath: boolean; permanent: boolean } | null;
  // Die Ziele einer Regel tragen KEIN weight: sie verteilen nichts.
  routes: {
    name: string;
    paths: string[];
    servers: { name: string; target: string; check: boolean }[];
    check: boolean;
    backendTls: 'off' | 'insecure' | 'verify' | `ca:${string}`;   // eigen je Regel, siehe unten
    backendVerifyHost: string | null;                              // eigen je Regel, siehe unten
    sendProxy: 'v1' | 'v2' | null;                                 // eigen je Regel
    rewrite: { from: string; to: string } | null;                  // eigen je Regel, siehe unten
  }[];
  // Das Verteilverfahren. null heißt: keine balance-Zeile, es gilt der
  // defaults-Block der Konfiguration — nicht "roundrobin".
  balance: 'roundrobin' | 'leastconn' | 'source' | 'uri' | 'random' | null;
  sticky: boolean;             // Sitzungsbindung über einen Cookie
  // Feste Header an den Besucher und an das Ziel, in der Reihenfolge der
  // Datei. `value` ist der Text, wie er ankommt (nicht maskiert).
  responseHeaders: { name: string; value: string }[];
  requestHeaders: { name: string; value: string }[];
  tunnel: boolean;             // `timeout tunnel 1h`: offene Verbindungen bleiben
  botCheck: boolean;           // neue Besucher lösen zuerst eine Aufgabe (docs/schutzregeln.md)
  guardExempt: boolean;        // Fehler dieses Ziels zählen nicht als auffälliges Verhalten
  paused: boolean;             // Besucher sehen die Wartungsseite (503) statt des Ziels
  compression: boolean;        // HAProxy packt Textantworten
  rewrite: { from: string; to: string } | null;   // der Anfang des Pfads, den das Ziel bekommt
  blockedCountries: string[];  // ISO-Codes, 403 an diesem Ziel
  allowedCountries: string[];  // gesetzt: nur von dort. Nie neben blockedCountries
  healthcheck: boolean;
  healthcheckPath: string;     // "/", wenn nichts anderes eingestellt ist
  healthcheckHost: string | null;   // null: domains[0]
  healthcheckStatus: string;   // "200-499", wenn nichts anderes eingestellt ist
  // Wie HAProxy die Ziele anspricht: HTTP, HTTPS ohne Prüfung des Zertifikats,
  // HTTPS mit Prüfung gegen die CAs des Systems oder gegen eine hinterlegte
  // Zertifizierungsstelle ("ca:intern-root", Namen aus /certificate-authorities).
  backendTls: 'off' | 'insecure' | 'verify' | `ca:${string}`;
  // Der feste Name, gegen den das Zertifikat der Ziele geprüft wird, statt der
  // Domain der Anfrage ("app01.intern.example"). null: die Domain der Anfrage.
  backendVerifyHost: string | null;
  sendProxy: 'v1' | 'v2' | null;       // PROXY-Protokoll zum Ziel
  // Client-Zertifikate der Besucher (mTLS). null: es wird nicht danach gefragt.
  clientCert: { ca: string; required: boolean; header: string | null } | null;
  editable: boolean;           // false → PATCH wird abgelehnt
  removable: boolean;          // false → DELETE wird abgelehnt
  // true: über dieses Ziel läuft die Adresse von Strix. DELETE wird abgelehnt,
  // auch bei removable: true, ebenso ein PATCH ohne die Domain der Adresse.
  surface: boolean;
  shadowedBy: string | null;   // ein Eintrag weiter oben nimmt ihm den Verkehr weg
  // Einträge, deren gesperrte Wildcard auch Domains dieses Ziels trifft. Dann ist es
  // nicht offen, auch wenn lockMode null ist.
  lockedBy: string[];
  extras: string[];            // Zeilen, die dieser Weg nicht abbilden kann
  health: 'up' | 'down' | 'partial' | 'unknown';
  onReserve: boolean;          // kein gewöhnliches Ziel antwortet, die Reserve ist eingesprungen
};

// data: {
//   services: Service[];
//   unreachable: { serverId: string; serverName: string; error: string }[];
// }
```

`unreachable` ist ein eigenes Feld und keine Ausnahme: eine leere Liste hieße
sonst „es gibt keine Einträge" statt „die Konfiguration ließ sich nicht lesen" —
und darauf würde eine Pipeline etwas anlegen, das es längst gibt. **Prüf das
Feld, bevor du aus einer leeren Liste einen Schluss ziehst.**

### `POST /services`

```jsonc
{
  "serverId": "local",                // weglassbar
  "scope": "KUNDEN",                  // Pflicht, aus GET /proxies
  "id": "kunde_shop",                 // optional, a-z 0-9 _; fehlt sie, ergibt sie sich aus domains[0]
                                      // strix_login, strix_bans, strix_watch und strix_caught gehören Strix
  "domains": ["kunde.example", "www.kunde.example"],   // Pflicht, die erste ist die Hauptdomain
  "servers": [{ "name": "", "target": "10.0.0.12:3000" }],   // Pflicht, außer bei redirect
  "redirect": null,                   // optional, siehe unten
  "routes": [],                       // optional
  "balance": null,                    // optional: Verteilverfahren
  "sticky": false,                    // optional: Sitzungsbindung
  "lockedDomains": [],                // optional
  "allowedIps": [],                   // Pflicht bei gesperrten Domains ohne lockPassword und lockUsers
  "openPaths": [],                    // optional, nur mit lockedDomains: "/health", "/api/*"
  "bypassIps": [],                    // optional, ebenso: IPs und Netze, die immer durchkommen
  "deniedPaths": [],                  // optional, ebenso: immer 403, außer für bypassIps
  "portalUsers": [],                  // optional, ebenso: angemeldete Adressen dieser Konten
  "portalGroups": [],                 // optional, ebenso: und dieser Benutzergruppen
  "userHeaders": null,                // optional, nur mit lockUsers/lockGroups: true oder eigene Namen
  "lockPassword": "…",                // optional: sperrt mit Passwort statt auf Adressen
  "responseHeaders": [{ "name": "X-Frame-Options", "value": "SAMEORIGIN" }],   // optional
  "requestHeaders": [],               // optional
  "tunnel": false,                    // optional: lange Verbindungen (WebSocket, Terminal)
  "botCheck": false,                  // optional: neue Besucher lösen zuerst eine Aufgabe
  "guardExempt": false,               // optional: Fehler dieses Ziels sperren niemanden
  "paused": false,                    // optional: Wartungsseite statt des Ziels, nicht bei der Oberfläche von Strix
  "compression": false,               // optional: Textantworten packen
  "rewrite": null,                    // optional: { "from": "/app", "to": "/" }
  "blockedCountries": [],             // optional: Besucher von dort bekommen 403
  "allowedCountries": [],             // optional, statt blockedCountries: nur Besucher von dort
  "healthcheck": true,
  "healthcheckPath": "/health",       // optional, sonst "/"
  "healthcheckStatus": "200-399",     // optional, sonst "200-499"
  "backendTls": "off",                // optional: "insecure", "verify" oder "ca:<name>", wenn das Ziel HTTPS spricht
  "backendVerifyHost": null,          // optional: Name im Zertifikat des Ziels, wenn es nicht die Domain nennt
  "dnsDomains": "auto",               // optional
  "dnsHook": "dns_cf"                 // nur für DNS-01, und nur bei mehreren Hooks nötig
}
→ data: { runId: string; serverId: string; serviceId: string }
```

**`serviceId` in der Antwort ist die ID, unter der der Eintrag angelegt wird.**
Ohne `id` im Rumpf vergibt Strix sie aus der Hauptdomain, wie im Dialog:
`shop.kunde.example` wird `shop_kunde_example`, `*.kunde.example` wird
`wildcard_kunde_example`, ist sie vergeben, kommt `_2`, `_3` dran. Unter dieser
ID steht der Eintrag danach in `GET /services/<id>`, und sie ändert sich nicht,
auch nicht mit der Hauptdomain. Wer die ID selbst bestimmen will, schickt sie
mit; dann gilt sie, oder es kommt `409`, wenn sie belegt ist.

**`preset` wird weiter angenommen** und in das übersetzt, was es in der Datei
immer war: `nextcloud` in die beiden Header der Antwort `X-Robots-Tag:
noindex,nofollow` und `X-Permitted-Cross-Domain-Policies: none`, `coolify` in
`tunnel: true`, `default` in nichts. Ein ausdrücklich in `responseHeaders`
genannter Header gleichen Namens gewinnt. Ein unbekanntes `preset` ergibt
`400`. In Antworten kommt `preset` nicht mehr vor: ein Eintrag aus der
Preset-Zeit steht dort mit seinen Headern bzw. `tunnel: true`.

Mehrere Einträge in `servers` sind Lastverteilung. Das reicht schon ohne
`balance` — dann verteilt HAProxy nach dem, was im `defaults`-Block steht. Mit
`balance` und `weight` bestimmst du, wie:

```jsonc
{
  "servers": [
    { "name": "web1", "target": "10.0.0.12:3000", "weight": 3 },
    { "name": "web2", "target": "10.0.0.13:3000", "weight": 1 }
  ],
  "balance": "leastconn",
  "sticky": true
}
```

Eine Pfad-Regel (gleiche Domain, anderer Port) sieht so aus:

```jsonc
"routes": [
  { "name": "terminal", "paths": ["/terminal"], "check": false,
    "servers": [{ "name": "", "target": "10.0.0.12:6002" }] }
]
```

### `GET /services/<id>`

Ein Eintrag. `404`, wenn es ihn nicht gibt. Antwort ist ein `Service` (siehe
oben).

### `PATCH /services/<id>`

**Ein Teil-Patch: weggelassen heißt unverändert, gesendet heißt gesetzt**, auch
`null` und die leere Liste. Das gilt für jedes Feld aus `POST /services`:

```jsonc
PATCH { "servers": [{ "target": "10.0.0.14:3000" }] }   // nur die Adresse
PATCH { "paused": true }                                 // Wartungsseite an
PATCH { "responseHeaders": [] }                          // alle Header an den Besucher weg
PATCH { "balance": null }                                // wieder die Vorgabe
```

- **Listen werden als Ganzes ersetzt**: ein Eintrag, der fehlt, ist weg. An einem, der
  bleibt, gilt dieselbe Regel für seine Felder. In `servers` wird er am `name`
  erkannt, ohne Namen am `target`, in `routes` am `name`. Hat das Ziel genau ein
  `servers` und kommt genau eines ohne Namen, ist es dasselbe mit neuer Adresse.
- **Die `id` im Pfad ist die alte.** Fehlt sie im Rumpf, bleibt sie, steht dort eine
  andere, wird umbenannt.
- **Eine Sperre für das ganze Ziel gilt auch für eine neue Domain.** Waren alle
  Domains gesperrt und nennt der Aufruf `lockedDomains` nicht, sind es danach
  wieder alle. Waren es einzelne, bleiben es diese. Wer eine Sperre beschreibt
  (`allowedIps`, `lockPassword`, `lockUsers`), ohne dass etwas gesperrt ist, muss
  `lockedDomains` nennen, sonst `400`.
- **Art wechseln:** `redirect` macht aus einem Ziel eine Weiterleitung. Alles, was
  sie nicht haben kann (`servers`, `routes`, Header, `tunnel`, `healthcheck`,
  `backendTls` und so weiter), fällt dabei weg. Wer im selben Aufruf eines davon
  schickt, bekommt `400`. `servers` macht aus einer Weiterleitung wieder ein Ziel.
  `redirect: null` ohne `servers` wird abgelehnt, es bliebe nichts übrig.
- **Zusammengesetzt wird im Lauf, unter der Sperre**, nicht aus dem Stand beim Aufruf:
  zwei Änderungen kurz hintereinander nehmen sich nichts weg.

Wer weiter `GET`, ändern, `PATCH` macht und alles zurückschickt, bekommt dasselbe wie
bisher. **Bis 0.11 ersetzte ein `PATCH` die ganze Definition**: wer ein Feld wegließ,
um es zurückzusetzen, schickt es jetzt ausdrücklich. Ein Skript für beide Fassungen
liest das Ziel, ändert es und schickt alles zurück.

Vorher `editable` prüfen. `false` heißt: der Block in der Konfiguration enthält
Zeilen, die dieser Weg nicht abbilden kann (`extras` sagt welche), und sie gingen
beim Speichern verloren. Löschen bleibt trotzdem erlaubt.

Domains, die aus der Liste fallen, verlieren ihren DNS-Eintrag — aber nur, wenn
Strix ihn selbst gesetzt hat.

Bei `surface: true` muss die Domain aus der Adresse von Strix in `domains`
bleiben (oder von einer Wildcard darin getroffen werden), sonst `409`. Ebenso
abgelehnt werden dort `rewrite`, eigene Angaben zum Healthcheck und eine
Länderregel, die den Aufrufer selbst träfe. Alles andere an dem Eintrag lässt sich ändern.

### `DELETE /services/<id>`

```jsonc
{ "removeDns": true }
```

**`removeDns` fehlt heißt: die DNS-Einträge bleiben stehen.** Der Dialog belegt
den Haken mit „ja" vor, weil ein Mensch ihn sieht und abwählen kann; ein Aufruf
ohne das Feld hat nichts gesagt. Entfernt wird ohnehin nur, was Strix
selbst gesetzt hat — ein A-Eintrag von Hand bleibt stehen und sagt das als
Schritt.

**Das Ziel der Oberfläche lässt sich nicht entfernen** (`surface: true`, `409`).
Über es ist Strix selbst erreichbar. Welches Ziel das ist, ergibt sich aus der
Adresse von Strix in den Einstellungen, nicht aus einem Namen. Wer es wirklich
loswerden will, ändert zuerst diese Adresse in der Oberfläche unter
„Allgemein". Danach lässt sich das Ziel entfernen. Über die API geht das nicht. Siehe
[`reverse-proxy.md`](reverse-proxy.md), „Das Ziel der Oberfläche ist geschützt".

### `GET /streams`, `POST /streams`

TCP-Weiterleitungen: ein Port dieses Servers, durchgereicht an ein Ziel
dahinter. Kein HTTP, keine Domain, kein Zertifikat, kein DNS-Eintrag — dafür
ein Port, und der ist eine Ressource des Servers.

Filter beim Lesen: `?scope=`. Mit `?port=` beantwortet derselbe
Endpunkt stattdessen die andere Frage:

```jsonc
GET /streams?port=5432&exclude=pg_alt
→ data: { serverId, serverName, port: 5432, free: false,
          reason: "In der Konfiguration gebunden von \"listen pg_intern\"." }
```

**Frag das, bevor du anlegst.** `haproxy -c` bindet keine Sockets: ein belegter
Port kommt durch die Prüfung und scheitert erst beim Reload. `exclude` ist beim
Ändern die eigene Kennung, sonst meldet der Test einen Konflikt mit sich selbst.
`free: true` mit gesetztem `reason` heißt „es ließ sich nicht
feststellen" — das ist keine Zusage.

```ts
type Stream = {
  serverId: string;
  serverName: string;
  id: string;                  // Kennung = Name des listen-Abschnitts
  scope: string | null;
  scopeSlug: string | null;
  name: string;                // frei gewählt, leer: keiner
  port: number | null;         // null: keine lesbare bind-Zeile, dann editable: false
  domains: string[];           // gesetzt: TLS dieser Domains wird auf Port 443 durchgereicht
  sendProxy: 'v1' | 'v2' | null;   // PROXY-Protokoll zum Ziel
  servers: { name: string; target: string; check: boolean; weight: number | null; backup: boolean }[];
  balance: 'roundrobin' | 'leastconn' | 'source' | 'random' | null;
  check: boolean;              // TCP-Verbindungsprobe auf den Zielen
  allowedSources: string[];    // feste Adressen
  portalUsers: string[];       // Konten, deren angemeldete Adressen den Port erreichen
  portalGroups: string[];      // ebenso Benutzergruppen
  blockedCountries: string[];  // wie beim Ziel, zusätzlich zu allowedSources
  allowedCountries: string[];
  openToAll: boolean;          // weder Adressen noch erlaubte Länder: von überall erreichbar
  editable: boolean;
  removable: boolean;
  extras: string[];
  health: 'up' | 'down' | 'partial' | 'unknown';
  onReserve: boolean;          // kein gewöhnliches Ziel antwortet, die Reserve ist eingesprungen
};

// data: { streams: Stream[]; unreachable: […] }
```

```jsonc
POST /streams
{
  "serverId": "local",              // weglassbar
  "scope": "KUNDEN",                // Pflicht
  "id": "pg_kunde",                 // optional, a-z 0-9 _; fehlt sie: tcp_<port>
  "name": "SSH Dateiserver",        // optional, höchstens 60 Zeichen
  "port": 5432,                     // Pflicht, 1–65535
  "servers": [{ "name": "db1", "target": "10.0.0.50:5432", "weight": null }],
  "balance": null,                  // optional; "uri" gibt es hier nicht
  "check": true,
  "allowedSources": ["10.0.0.0/8"], // optional — leer heißt von überall
  "portalUsers": [],                // optional — dann heißt eine leere Liste oben nicht „von überall“
  "allowedCountries": ["DE"]        // optional, oder blockedCountries
}
→ data: { runId: string; serverId: string; streamId: string }
```

Ohne `id` vergibt Strix die Kennung aus dem Port (`tcp_5432`, ist sie vergeben,
`tcp_5432_2`) und nennt sie als `streamId`. Sie bleibt, auch wenn sich der Port
später ändert.

**`allowedSources` wegzulassen ist erlaubt und heißt „von überall".** Strix setzt
dir nichts vor: welche Absender an diesen Port dürfen, weißt nur
du. Welche der beiden Formen es war, steht im Protokoll.

`balance` kennt hier vier Werte statt fünf. `uri` fehlt, weil es den angefragten
Pfad liest, und den gibt es in `mode tcp` nicht — HAProxy lehnt die Datei ab.

Vier Ports sind gesperrt und kommen als `400` zurück: **22** (SSH, der Zugang
zum Server), **80**, **443** und **8888** (die ACME-Challenge, ohne die sich
kein Zertifikat mehr erneuern lässt).

**TLS durchreichen** ist dieselbe Route mit `domains` statt `port`:

```jsonc
POST /streams
{
  "scope": "KUNDEN",
  "domains": ["mail.example.org", "*.mail.example.org"],
  "servers": [{ "name": "", "target": "10.0.0.60:443", "weight": null }],
  "check": true,
  "dnsDomains": "auto"              // optional, wie bei den Zielen, nur beim Anlegen
}
```

HAProxy liest nur den Namen aus dem Aufbau der Verbindung (SNI), das Zertifikat liegt am Ziel. `port` darf fehlen
oder `443` sein. Ohne `id` heißt der Eintrag `tls_mail_example_org`, eine eigene muss mit `tls_` beginnen. Eine Domain,
die schon ein anderes Ziel bedient, ergibt `409`. Sperren, Länder, Schutzregeln und Ratenbegrenzung greifen an diesen
Domains nicht, nur was am Eintrag selbst steht (`allowedSources`, angemeldete Adressen, seine Länder). Aus einer Portweiterleitung wird durch `PATCH` kein durchgereichtes TLS und
umgekehrt.

**`sendProxy`** (`"v1"`, `"v2"` oder `null`) schickt dem Ziel die Adresse des Absenders über das PROXY-Protokoll. Das
Ziel muss es erwarten.

**Die Firewall macht dieser Aufruf nicht auf.** Er ändert `haproxy.cfg` und lädt
HAProxy neu, mehr nicht. Damit der Port von außen erreichbar ist, muss er
zusätzlich freigegeben sein — auf dem Server (nftables, ufw, firewalld) und in
der Firewall des Anbieters, falls davor eine liegt. Ein Lauf mit
`status: "success"` sagt darüber nichts: er sagt, dass HAProxy jetzt lauscht.

### `GET /streams/<id>`, `PATCH /streams/<id>`, `DELETE /streams/<id>`

Wie bei den Zielen: ein Teil-Patch, die `id` im Pfad ist die **alte**.
Vorher `editable` prüfen.

Das gilt auch für `allowedSources`: weggelassen bleibt die Liste, wie sie ist.
**`allowedSources: []` öffnet den Port für alle.** Bis 0.11 tat das auch ein
weggelassenes Feld, und wer nur ein Ziel änderte, machte nebenbei eine Datenbank von
überall erreichbar.

`DELETE` braucht keinen Rumpf (`serverId` ist weglassbar). Kein `removeDns` — es
gibt keinen Eintrag, der dazugehören könnte. Der Port nimmt danach keine
Verbindungen mehr an, und was gerade darüber läuft, bricht ab.

### `/portal`

`GET` liefert `{ page, minutes, entries, grants }`. `page` ist `null`, solange nichts eingerichtet ist, und
trägt `paused: true`, wenn das Portal aus ist. `entries` sind die Ziele und Weiterleitungen mit angemeldeten
Adressen, `only: true` heißt: ohne Portal ist der Eintrag für alle zu. `grants` nennt je Anmeldung die
Adressen mit ihrem Ende, nur auf diesem Knoten.

```jsonc
// POST: einrichten. domain ist Pflicht, der Rest wie beim Anlegen eines Ziels.
{ "domain": "vpn.example.org", "minutes": 60, "dnsDomains": ["vpn.example.org"] }
// PATCH: ändern. on: false beendet alle Freischaltungen sofort.
{ "on": true, "minutes": 120 }
// In beiden: was darüber erreichbar sein soll, und für wen.
{ "entries": ["tcp_2211"], "users": ["ada@example.org"], "groups": ["Technik"] }
```

`entries` nennt Kennungen aus `candidates` in der Antwort von `GET`: TCP-Weiterleitungen und gesperrte Websites,
die noch nicht über das Portal erreichbar sind. `open: true` heißt, dass bisher jeder hineinkommt, danach nur noch
die Auswahl. Beim Einrichten entstehen die Vorgänge dafür, sobald die Seite steht, bei `PATCH` sofort
(`accessRunIds`). Wieder entfernen: `portalUsers` und `portalGroups` am Eintrag selbst.

`minutes` ist 15, 30, 60, 120, 240, 480, 720 oder 1440. Die Antwort trägt `runId`, bei `PATCH` `null`, wenn
sich an `haproxy.cfg` nichts ändert.

### `GET /runs`, `GET /runs/<runId>`

`GET /runs` ist die Historie. Eine verlorene Lauf-ID findest du sicherer mit einem
`Idempotency-Key` wieder: `mine=true` liefert die Läufe **aller** Keys, nicht nur
deine, und ein Lauf nennt nicht, welcher Aufruf ihn begonnen hat. Filter: `?serviceId=` `?status=` `?action=`
`?limit=` (max. 100) `?offset=`, dazu `?mine=true` für die Vorgänge über diese
Schnittstelle (und `?serverId=`, das nur `local` kennt). `serviceId` ist bei
einer TCP-Weiterleitung ihre Kennung.

```ts
type Run = {
  id: string;
  serverId: string;             // "local"
  serverName: string;
  action:
    | 'create' | 'update' | 'delete'
    | 'stream-create' | 'stream-update' | 'stream-delete'
    | 'settings' | 'scope-add' | 'scope-remove'
    | 'certificate' | 'import' | 'version-restore'
    | 'takeover' | 'trial-end';
  serviceId: string;
  renamedTo: string | null;
  status: 'running' | 'success' | 'error';
  phase:
    | 'queued' | 'dns' | 'preflight' | 'certificate'
    | 'checking' | 'installing' | 'cleanup' | 'done';
  startedAt: string;            // ISO
  completedAt: string | null;
  duration: number | null;      // Sekunden
  error: string | null;
  steps: { label: string; ok: boolean; detail?: string }[];
  log: string;                  // dieselben Schritte als Text
};
```

`phase` ist für eine Anzeige, nicht für eine Entscheidung. Die trifft `status`.
Ein `stream-*`-Lauf überspringt `dns` und `certificate` — er beantragt kein
Zertifikat. `queued` heißt: ein anderer Vorgang am selben HAProxy läuft noch,
dieser wartet dahinter und beginnt danach mit `preflight`.

`GET /runs` liefert dieselben Felder plus `domains`, `targets` und
`triggeredBy`, aber kein `log`. Bei einer TCP-Weiterleitung steht in `domains`
der Port statt einer Domainliste: nach dem Löschen gibt es nichts mehr, woraus
sich die Adresse lesen ließe, unter der sie erreichbar war.

### `GET /versions`, `GET /versions/<id>`, `POST /versions/<id>/restore`

Nach jedem Schreiben an `haproxy.cfg` speichert Strix den Stand, je Inhalt
einmal, die letzten 50.

```ts
// GET /versions
type List = {
  versions: Version[];            // die neueste zuerst
  keep: number;                   // 50
  changedOutside: boolean | null; // true: die Datei wurde seither von Hand geändert
};
type Version = {
  id: string;
  savedAt: string;                // ISO
  firstSavedAt: string;           // früher, wenn der Stand wiederkam
  cause: Run['action'] | 'base-config' | 'users' | 'upgrade' | 'sync' | 'manual' | 'initial';
  by: string | null;              // null: von Hand, unbekannt
  subject: string | null;         // wie serviceId am Lauf
  runId: string | null;
  sha256: string;
  lines: number;
  current: boolean;               // steht jetzt in haproxy.cfg
};

// GET /versions/<id>
type Diff = {
  version: Version;
  diff: {
    added: number; removed: number;
    hunks: { kind: 'same' | 'added' | 'removed'; before: number | null; after: number | null; text: string }[][];
  };
};
```

Der Unterschied läuft von heute zur Fassung: `added` käme mit dem Zurückholen
dazu, `removed` fiele weg. **Hashes, Passwörter und Schlüssel stehen als `***`
da**, den Text einer Fassung gibt die API nicht heraus. Ist nur ein Geheimnis
anders, sehen die beiden Zeilen gleich aus.

`POST /versions/<id>/restore` braucht keinen Rumpf und antwortet mit
`{ runId, serverId, versionId }`. Er ersetzt die ganze Datei: jede spätere
Änderung fällt weg, der heutige Stand bleibt als Fassung stehen. Zertifikate und
DNS-Einträge kommen nicht zurück. `409` mit Grund und ohne Änderung, wenn etwas
fehlt, worauf die Fassung zeigt, wenn die Oberfläche von Strix nicht mehr
erreichbar wäre, auf einem Folgeknoten und für den heutigen Stand. Hat die Fassung
eine andere Liste in `proxyProtocolFrom` und könnte Ihre Verbindung daran abreißen,
kommt ebenfalls `409`. Mit `{ "confirmProxyProtocol": true }` im Rumpf gilt es
trotzdem. `404`: die Fassung gibt es nicht (mehr).

### `GET /scopes`, `POST /scopes`, `DELETE /scopes`

```jsonc
POST   { "name": "KUNDEN" }
DELETE { "name": "KUNDEN" }
→ data: { name, runs: [{ runId, serverId, serverName }] }
```

Die Marker einer Gruppe stehen in `haproxy.cfg`. `runs` ist eine Liste mit
**genau einem Eintrag**. Wer über die Liste iteriert und alle abwartet, macht
das Richtige. Ein `serverId` nimmt die Route nicht.

Name: 2 bis 24 Zeichen, `a-z 0-9 _ -`, beginnt mit einem Buchstaben. Entfernen
geht nur, wenn die Gruppe leer ist. Umbenennen gibt es nicht. Die Gruppe, in
der das Ziel der Oberfläche liegt (`surface: true` am Eintrag), wird mit `409`
abgelehnt, mit diesem Grund statt mit „nicht leer".

`GET` liefert `[{ serverId, serverName, scopes, error }]` (ein Eintrag).

### `GET /settings`, `PATCH /settings`

Was keinem Dienst gehört, sondern HAProxy als Ganzem.

```ts
// GET
type Settings = {
  serverId: string;
  serverName: string;
  httpsLines: string[] | null;  // null: der Marker fehlt, es gibt keine Stelle dafür
  formerExempt: string[];       // Admin-IPs aus der Zeit bis 0.11, die Länder- und Ratensperre noch ausnehmen. Sonst leer
  protection: {                 // null: der Block # Zugriffsschutz ist von Hand geändert
    blockedIps: string[];       // 403 für jeden Dienst
    blockedCountries: string[]; // ISO-Codes, 403 für jeden Dienst
    allowedCountries: string[]; // gesetzt: nur von dort, nie neben blockedCountries
    rateLimit: { requests: number; period: '10s' | '1m' | '10m' } | null;
  } | null;
  shield: {                     // null: der Block # Schutzregeln ist von Hand geändert
    probes: 'off' | 'log' | 'block';          // Angriffsmuster
    ban: { hits: number; duration: '10m' | '1h' | '24h' } | null;   // nur mit probes: 'block'
    guard: {                    // auffälliges Verhalten, null: aus
      logins: number | null;    // gescheiterte Anmeldungen in 10 Minuten, 3 bis 1000
      scans: number | null;     // 404 in einer Minute, 10 bis 10000
      duration: '10m' | '1h' | '24h';
    } | null;
    lists: ('spamhaus' | 'attackers' | 'tor' | 'vpn' | 'hosting')[];   // öffentliche Sperrlisten
    checks: ('tor' | 'vpn' | 'hosting')[];   // statt sperren: erst die Bot-Prüfung lösen
    bot: 'targets' | 'surge' | 'always';
    surgeRate: number;          // Anfragen je Sekunde, ab denen 'surge' jeden prüft
    difficulty: 'easy' | 'normal' | 'hard';
    freePaths: string[];        // Pfade ohne Prüfung
    freeIps: string[];          // Adressen und Netze ohne Prüfung, höchstens 50
  } | null;
  // Adressen eines Load Balancers davor, von denen HAProxy das PROXY-Protokoll verlangt. null: von Hand eingerichtet.
  proxyProtocolFrom: string[] | null;
  editable: boolean;
  dnsHooks: string[];
};
```

**Ein Teil-Patch, wie bei den Zielen**: was nicht im Rumpf steht, bleibt stehen.
Ein Aufruf zum Sperren einer Adresse soll nicht nebenbei HSTS
entfernen.

```jsonc

PATCH { "addBlockedIps": ["198.51.100.7"] }   // sperren, ebenso removeBlockedIps, addBlockedCountries, removeBlockedCountries
PATCH { "shield": { "addFreePaths": ["/api/webhook"] } }   // ausnehmen, ebenso addFreeIps

PATCH { "httpsLines": ["option forwardfor", …] }
PATCH { "blockedCountries": ["RU", "CN"] }    // die ganze Liste ersetzen
PATCH { "allowedCountries": ["AT", "CH", "DE"] }   // nur diese zulassen, blockedCountries fällt weg
PATCH { "blockedIps": ["203.0.113.0/24"] }
PATCH { "rateLimit": { "requests": 300, "period": "10s" } }
PATCH { "rateLimit": null }                   // abschalten
PATCH { "proxyProtocolFrom": ["192.0.2.10"] }  // die ganze Liste ersetzen, [] schaltet ab
PATCH { "shield": { "guard": { "logins": 10, "scans": 100, "duration": "1h" } } }
PATCH { "shield": { "lists": ["spamhaus"] } } // die ganze Liste ersetzen
→ data: { runId, serverId, protection }
```

Ein Land, das die GeoIP-Tabelle nicht kennt, wird mit `400` abgelehnt. Eine Sperre,
die den Aufrufer selbst träfe, mit `409`. Solange `allowedCountries` gesetzt ist, meinen
`addBlockedCountries` und `removeBlockedCountries` diese Liste: sperren nimmt ein Land heraus,
zulassen nimmt es auf. Was die Sperren in `haproxy.cfg` schreiben, steht in
`docs/reverse-proxy.md`, „Der Zugriffsschutz".

**`proxyProtocolFrom` kann Verbindungen kappen.** Von eingetragenen Adressen verlangt HAProxy das PROXY-Protokoll
auf Port 80 und 443, von allen anderen nimmt es keines an. Kommt der Aufruf selbst von einer neuen Adresse der Liste
oder fällt eine weg, antwortet die Route mit `409` und dem Grund. Mit `"confirmProxyProtocol": true` gilt es trotzdem.
Höchstens 20 Einträge, kein Netz größer als /8 (IPv6: /16).

**`shield` sind die Schutzregeln** ([`schutzregeln.md`](schutzregeln.md)). Auch hier
bleibt stehen, was im Objekt fehlt. `ban`, `guard`, `lists` und `checks` gelten dabei als
Ganzes: `{ "guard": { "logins": 10 } }` zählt danach keine fehlenden Seiten mehr.
`null` schaltet `ban` und `guard` ab. Wer `probes` von `"block"` wegstellt, muss
`ban: null` mitschicken, sonst `400`.

- **Ist eine Schutzregel unter „Allgemein“ ausgeschaltet, endet ein `shield`, das sie einstellt, mit `409`.**
  `GET` zeigt sie dann als aus. Die Liste ist `experimental` in
  `PATCH /api/internal/settings` ([`strix-api.md`](strix-api.md)).
- `409` auch, wenn der Block von Hand geändert ist (`shield: null`) oder schon eine
  eigene Regel `track-sc0` benutzt. Mit `"replace": true` im Objekt schreibt Strix den
  geänderten Block neu, eigene Zeilen darin gehen verloren.
- Wer gerade gesperrt ist, eine Sperre aufheben und die Listen sofort holen gibt es nur in
  der Oberfläche.

**Eine gemeinsame Liste der Admin-IPs gab es nur bis 0.11.** `adminIps`,
`addAdminIps` und `removeAdminIps` enden mit `400`. Wer an ein gesperrtes Ziel darf,
steht dort in `allowedIps`.

### `GET /certificates`

Ein Zertifikat entsteht und vergeht mit seinem Ziel. Was übrig bleibt (von
einem gelöschten Ziel, von Hand ausgestellt, ein gescheiterter Antrag),
entfernt `DELETE /certificates?domain=<mainDomain>`, aber nur, solange kein
Ziel es hält: das prüft `removeAcmeCertificate` im Lock, dieselbe Regel wie
auf der Zertifikatsseite (`409` mit den Zielen sonst). Synchron, Antwort
`{ mainDomain, reloaded }`. Hochgeladene Zertifikate entfernt und ersetzt nur
die Oberfläche, weil nur sie hochladen kann.

`POST /certificates/issue` mit `{ "mainDomain": "*.example.com", "dnsHook"?: "dns_cf" }`
stellt einen Antrag erneut, der nie ausgestellt wurde. Nur mit seinen eigenen Domains; ein ausgestelltes Zertifikat gibt
`409`, das erneuert Strix selbst. Antwort `{ runId }`, Stand unter `/runs/<runId>`.

```ts
type ProxyCertificates = {
  serverId: string;
  serverName: string;
  acmeReady: boolean;
  dnsHooks: string[];
  certificates: {
    mainDomain: string;
    domains: string[];
    keyLength: string | null;
    renewAt: string | null;   // Zeitpunkt der nächsten Erneuerung
    usedBy: string[];         // Dienst-IDs; leer = übrig oder von Hand ausgestellt
  }[];
  error: string | null;
};
```

### `GET`, `POST`, `DELETE /certificate-authorities`

Die hinterlegten Zertifizierungsstellen, gegen die ein Ziel das Zertifikat
seines Backends (`backendTls: "ca:<name>"`) oder die seiner Besucher (`clientCert`)
prüfen kann. Gedacht für Ziele mit
Zertifikat aus einer internen CA. Das sind Vertrauensanker und keine
Zertifikate, die HAProxy Besuchern ausliefert (die stehen unter
`/certificates`).

```ts
type CertificateAuthorities = {
  warnDays: number;            // ab so vielen Tagen vor dem Ablauf gilt eine Stelle als „läuft bald ab"
  authorities: {
    name: string;              // "intern-root": so heißt sie in backendTls ("ca:intern-root")
    file: string;              // "/etc/haproxy/strix-ca/intern-root.pem"
    certificates: {            // leer: die Datei ist nicht lesbar
      subject: string;
      issuer: string;
      notBefore: string;       // ISO
      notAfter: string;
      fingerprint: string;     // SHA-256, "AB:CD:…"
      selfSigned: boolean;
      ca: boolean;
    }[];
    notAfter: string | null;   // der früheste Ablauf der Datei
    daysLeft: number | null;   // negativ: abgelaufen
    // Ziele, die gegen sie prüfen: ihr Backend ("target"), ihre Besucher ("visitors") oder beide
    usedBy: { id: string; slug: string | null; checks: ('target' | 'visitors')[] }[];
    // Die Sperrliste für Client-Zertifikate. null: keine. info: null: nicht lesbar
    crl: { file: string; info: { thisUpdate: string; nextUpdate: string | null; revoked: number } | null } | null;
    crlDaysLeft: number | null;
    crlEnding: boolean;        // läuft bald ab oder ist abgelaufen
  }[];
  error: string | null;        // gesetzt: nicht lesbar, die Liste heißt dann „unbekannt"
};
```

`POST` mit `{ "name": "intern-root", "certificate": "-----BEGIN CERTIFICATE-----…", "replace"?: true }`
hinterlegt eine Stelle. `certificate` ist PEM, ein Zertifikat oder mehrere
hintereinander (Root und Zwischenstellen). Der Name: Kleinbuchstaben, Ziffern
und Bindestriche, höchstens 40 Zeichen. Er wird zum Dateinamen und bleibt.
Synchron, Antwort `{ name, file, certificates, notAfter, crlNextUpdate, reloaded, usedBy, warnings }`.

- **Hochladen geht hier**, anders als bei `/certificates`: in der Datei steht
  kein Geheimnis. Ein privater Schlüssel im Text ergibt `400`, ebenso ein
  abgelaufenes Zertifikat und das Zertifikat eines Servers, das weder eine CA
  noch selbst signiert ist.
- **Ohne `replace: true` wird ein vergebener Name nicht überschrieben** (`409`).
  Mit `replace` wird die Datei einer vorhandenen Stelle ausgetauscht (`404`,
  wenn es sie nicht gibt). Benutzt ein Ziel sie, prüft HAProxy die
  Konfiguration und lädt neu (`reloaded: true`). Ziele, deren Zertifikat die
  neue Datei nicht bestätigt, antworten danach mit 503.
- **`crl`** ist die Sperrliste für Client-Zertifikate, PEM, bei mehreren Stellen eine je Stelle hintereinander.
  `{ "name": "firma", "crl": "-----BEGIN X509 CRL-----…", "replace": true }` ohne `certificate` tauscht nur sie aus, das
  ist der Aufruf für ein Skript. `null` entfernt sie, ein fehlendes Feld lässt sie stehen. Eine abgelaufene, fremde oder
  unvollständige ergibt `400`: HAProxy lehnte damit jedes Client-Zertifikat ab.
- `warnings` ist eine Liste von Sätzen, etwa dass ein selbst signiertes
  Zertifikat eines Servers nur genau dieses Ziel durchlässt.

`DELETE /certificate-authorities?name=<name>` entfernt eine Stelle, aber nur,
solange `haproxy.cfg` ihre Datei nirgends nennt (`409` mit den Zielen sonst):
mit einer `ca-file`, die fehlt, lädt HAProxy die ganze Konfiguration nicht
mehr. Antwort `{ name }`.

Ein Ziel mit `backendTls: "ca:<name>"` oder `clientCert`, dessen Stelle nicht hinterlegt ist,
wird beim Anlegen und Ändern mit `409` abgelehnt, bevor ein Lauf startet.

### Was es hier bewusst nicht gibt

**Die DNS-Zugangsdaten für Wildcards** (in der Oberfläche unter Reverse-Proxy →
Einstellungen). Sie hinterlegen einen Token für DNS-01, eine Einrichtung, die man
einmal macht, und zwar für einen ganzen Anbieter: je Anbieter gibt es genau
einen Zugang, ein zweiter überschreibt den ersten. Ein Aufruf, der das nebenbei
tut, nähme dem ersten Zertifikat bei der nächsten Erneuerung den richtigen
Token weg, und auffallen würde es zwei Monate später. Ohne ein Geheimnis im Aufruf geht der
Weg über einen CNAME (`POST /dns/delegations`).

## Die Felder eines Eintrags

Was hier „fehlt“ heißt, gilt beim Anlegen. Beim Ändern bleibt ein fehlendes Feld immer, wie es ist.

| Feld | Regel |
|---|---|
| `id` | Beim Anlegen freiwillig: fehlt sie, ergibt sie sich aus `domains[0]` und steht als `serviceId` in der Antwort. Gesetzt: `a-z 0-9 _`, beginnt mit Buchstabe oder Ziffer. Es ist der Backend-Name in der Konfiguration und muss dort frei sein. |
| `scope` | Der Name aus `GET /proxies`, in Großschreibung wie im Marker. |
| `domains` | Mindestens eine, kleingeschrieben, keine Dubletten. **`domains[0]` ist die Hauptdomain**: nach ihr heißt die PEM-Datei, und sie geht als Host-Header in den Healthcheck. Wildcards werden `*.kunde.example` geschrieben — ein Stern woanders ist ein Tippfehler und wird abgelehnt. |
| `servers` | Mindestens eins, außer bei einer Weiterleitung. `target` ist `host:port`, Port 1–65535. `name` darf leer sein, dann heißen sie `server1`, `server2`, … Mehr als eins ist Lastverteilung. |
| `servers[].weight` | Der Anteil eines Ziels im Verhältnis zu den anderen, 0 bis 256. **Fehlt oder `null` heißt: es wird keine `weight`-Angabe geschrieben** und HAProxys Vorgabe gilt (alle gleich) — nicht 1. **`0`** nimmt ein Ziel aus der Verteilung, ohne seine gebundenen Sitzungen abzuwerfen: der Weg, einen Server in Ruhe herauszunehmen. Es gibt sie **nur am Backend des Dienstes**, nicht an den Zielen einer Pfad-Regel: die verteilt nichts, sie trennt. |
| `servers[].backup` | `true`: eine Reserve. Sie bekommt erst dann etwas, wenn kein anderes Ziel antwortet, bei mehreren die erste, die antwortet. Braucht `healthcheck` (bei einer TCP-Weiterleitung `check`), mindestens ein Ziel ohne `backup` und kein `weight`, sonst `400`. Fehlt das Feld: ein gewöhnliches Ziel. Nicht an den Zielen einer Pfad-Regel. Ob sie eingesprungen ist, sagt `onReserve`. |
| `balance` | `roundrobin`, `leastconn`, `source`, `uri` oder `random`. `null` schreibt keine `balance`-Zeile und lässt den `defaults`-Block der Konfiguration gelten. Bei einer Weiterleitung wird ein Wert abgelehnt: sie hat keine Ziele. |
| `sticky` | Sitzungsbindung über einen Cookie, den HAProxy selbst setzt und vor dem Ziel wieder aus der Anfrage nimmt. Nötig für alles, was Sitzungen im Arbeitsspeicher hält statt in einer gemeinsamen Datenbank; ohne das wird ein Besucher bei jeder Anfrage neu angemeldet. Schließt eine Weiterleitung aus. |
| `redirect` | Statt `servers`: die Domains werden weitergeleitet. `to` ist eine vollständige Adresse mit Schema (`https://example.com`) ohne Leerzeichen, `#` oder Anführungszeichen, `%20` und Ähnliches wörtlich. `keepPath: true` hängt Pfad und Query an (`/preise` → `…/preise`, ein `/` am Ende von `to` fällt dabei weg), `false` schickt alles auf die Zieladresse selbst. `permanent: true` ist 301, sonst 302. **Zusammen mit `servers`, `routes`, Headern oder `tunnel` wird der Rumpf abgelehnt**: alle setzen ein Backend mit Zielen voraus, und auf die Antwort einer Weiterleitung, die HAProxy selbst erzeugt, wirken Header-Regeln nicht. Ein Zertifikat wird trotzdem ausgestellt. |
| `routes` | Gleiche Domain, anderer Port (der Fall ist Coolify: Oberfläche 8000, Terminal 6002). `name` wie `id`, `paths` beginnen mit `/` und enthalten weder Leerzeichen noch `#`, Anführungszeichen oder `\`, jeder Pfad nur einmal über alle Regeln. `check: true` ist ein reines TCP-`check` ohne HTTP-Prüfung — eine WebSocket-Strecke antwortet auf `GET /` nicht mit 200 und flöge sonst aus dem Betrieb. Liegt ein Pfad unter dem kürzeren einer anderen Regel (`/api/v2` unter `/api`), stellt Strix die Regel mit dem längeren davor. Nehmen zwei Regeln einander Pfade weg: `400`. |
| `lockedDomains` | Die gesperrten Domains. Wer hineindarf, sagt eines der drei Felder darunter; beim Anlegen ohne eines davon: `409`. Jede muss zum Eintrag gehören — bei `*.kunde.example` zählt auch `intern.kunde.example` dazu. |
| `allowedIps` | Die IPs und Netze, von denen die Domains aus `lockedDomains` erreichbar sind, alle anderen bekommen 403. Gilt nur für dieses Ziel. **Fehlt das Feld beim Ändern, bleibt die Liste, wie sie ist.** Neben `lockPassword` oder `lockUsers` zählt es nicht. |
| `lockPassword` | Sperrt die Domains aus `lockedDomains` mit einer Passwortabfrage statt auf Adressen. 8 bis 128 Zeichen. Gespeichert wird nur ein Hash in `haproxy.cfg`; zurück kommt das Passwort nie, `lockMode` im GET sagt nur die Art. Ein neues Passwort meldet alle ab, die schon durchgelassen sind. Braucht HAProxy 2.4 oder neuer, sonst `400`. |
| `lockUsers` | Beschränkt die Domains aus `lockedDomains` auf Konten von Strix, genannt mit E-Mail-Adresse oder Kennung. Besucher melden sich unter `/.strix/anmelden` derselben Domain an. Zurück kommen die Kennungen (`lockMode: "users"`). Nicht zusammen mit `lockPassword`. Eine leere Liste nimmt diese Art der Sperre weg, ein fehlendes Feld lässt sie stehen, solange auch `passwordLock` fehlt. Unbekannte Konten: `400`. Programme, die sich nicht im Browser anmelden, kommen nur über `openPaths` oder `bypassIps` durch. |
| `portalUsers`, `portalGroups` | Konten (E-Mail-Adresse oder Kennung) und Benutzergruppen (Name oder Kennung), deren angemeldete Adressen durchkommen, zusätzlich zu `allowedIps`, `lockUsers` oder `lockPassword`. An einer TCP-Weiterleitung zusätzlich zu `allowedSources`. Ohne eingerichtetes Portal kommt darüber niemand durch. `[]` oder `null` nimmt sie weg, ein fehlendes Feld lässt sie stehen. Siehe [`captive-portal.md`](captive-portal.md). |
| `customBackend`, `customFrontend` | Eigene HAProxy-Zeilen als Liste: im Backend des Ziels, und `http-request`-Regeln nach der Sperre, die Strix auf die Domains des Ziels begrenzt. Setzen und ändern nur Keys mit „Alles“ (sonst `403`), ein fehlendes Feld lässt sie stehen. `[]` oder `null` nimmt sie weg. Vorher prüfen: `POST /services/preview` mit demselben Rumpf, beim Ändern dazu `"target": "<id>"`. Die Antwort nennt `problems` je Feld (`area`) und Eintrag (`line`, von 0), `other`, `warnings` und `diff`. Was nicht geht, steht in [`reverse-proxy.md`](reverse-proxy.md), „Eigene HAProxy-Zeilen“. |
| `openPaths` | Pfade der gesperrten Domains, die für jeden offen sind, mit jeder Methode und WebSocket: genau (`/health`) oder alles darunter (`/api/*`, nicht `/api` und nicht `/apifoo`). Ein Pfad mit `..`, `//`, `%2e` oder `%2f` bleibt gesperrt. Höchstens 50. |
| `lockGroups` | Benutzergruppen, deren Mitglieder durchkommen, genannt mit Namen oder Kennung, neben oder statt `lockUsers`. Nicht die Gruppen von Zielen (`scope`). Wer beim Ändern nur eines der beiden Felder nennt, behält das andere. |
| `userHeaders` | Gibt dem Ziel den angemeldeten Benutzer als Kopfzeilen mit, nur zusammen mit `lockUsers` oder `lockGroups`. `true` nimmt `Remote-User`, `Remote-Email`, `Remote-Name` und `Remote-Groups`, ein Objekt mit `user`, `email`, `name`, `groups` nennt eigene Namen, `null` darin lässt eine Angabe weg. Fehlt das Feld beim Ändern, bleibt es, wie es ist, auch wenn die Art der Sperre wechselt: das Ziel glaubt den Kopfzeilen vielleicht weiter, und Strix entfernt sie aus jeder Anfrage. **Das Ziel darf nur über Strix erreichbar sein.** Wer es direkt aufruft, gibt sich sonst als jeder Benutzer aus. |
| `bypassIps` | IPs und Netze, die immer durchkommen, ohne Anmeldung und auch auf `deniedPaths`. Mit `lockPassword` oder `lockUsers` sehen alle anderen die Anmeldung. Mit `allowedIps` lohnt sich das Feld nur neben `deniedPaths`. |
| `deniedPaths` | Pfade, die immer 403 liefern, auch nach der Anmeldung und für `allowedIps`. Schreibweise wie `openPaths`, gewinnt gegen sie. `/admin/*` meint auch `/admin`, Groß- und Kleinschreibung zählt nicht. Ist einer gesetzt, bekommen auch Anfragen mit `..` oder kaputter Kodierung 403. Höchstens 50, nicht am Ziel der Oberfläche. |
| | Für alle drei: mit jeder Art der Sperre, ohne gesperrte Domain `400`. **Fehlt ein Feld beim Ändern, bleibt die Liste, wie sie ist.** `[]` oder `null` leert sie. |
| `passwordLock` | Nur beim Ändern von Belang. **Fehlt das Feld, bleibt die Art der Sperre, wie sie ist**: ein Eintrag mit Passwort behält es, einer auf Adressen bleibt dort. `"unchanged"` verlangt ausdrücklich, dass das bestehende Passwort bleibt (`409`, wenn keins da ist). `null` stellt auf Adressen um, dann muss `allowedIps` dabei sein. Ein Hash oder Cookie-Wert wird nie angenommen. |
| `responseHeaders`, `requestHeaders` | Feste Header an den Besucher bzw. an das Ziel, je `{ name, value }`, höchstens 20 je Richtung. Sie stehen in jedem Backend des Eintrags, auch in denen der Pfad-Regeln. `name`: Buchstaben, Ziffern, Bindestrich, je Richtung nur einmal; Header der Übertragung (`Content-Length`, `Transfer-Encoding`, `Connection`, `Upgrade` …) werden abgelehnt. `value`: druckbares ASCII, bis 1024 Zeichen, **wörtlich**: `%[src]` kommt als Text an und wird nicht ausgewertet. Ein Header der Antwort, den die globalen Einstellungen auch setzen, wird von dort überschrieben; einer der Anfrage ersetzt den globalen. Leere Einträge (`name` und `value` leer) fallen weg. |
| `tunnel` | `true` schreibt `timeout tunnel 1h` in jedes Backend des Eintrags. Ohne das reißen WebSocket, Terminal und Live-Ansicht nach der Zeit aus dem `defaults`-Block ab, üblicherweise nach einer Minute ohne Daten. |
| `botCheck` | `true`: jeder neue Besucher löst im Browser zuerst eine Rechenaufgabe (docs/schutzregeln.md). Hält alles ohne JavaScript ab, auch gewollte Apps und Schnittstellen. Fehlt das Feld: aus. Bei einer Weiterleitung fällt es weg. Sind experimentelle Funktionen ausgeschaltet, wird es gespeichert, wirkt aber nicht. |
| `guardExempt` | `true`: Fehler dieses Ziels (401, 403, 404) zählen nicht als auffälliges Verhalten (`shield.guard`, docs/schutzregeln.md). Für Anwendungen, die im normalen Betrieb oft so antworten. Eine bestehende Sperre gilt auch an diesem Ziel. Fehlt das Feld: aus, die Fehler zählen mit. Bei einer Weiterleitung fällt es weg. |
| `preset` | Nur noch angenommen, nie gemeldet: `nextcloud` wird zu den beiden Headern der Antwort, `coolify` zu `tunnel: true`, `default` zu nichts. Ein anderer Wert ergibt `400`. |
| `compression` | `true`: HAProxy packt HTML, CSS, JavaScript, JSON, XML und SVG für Besucher, die gzip können. Schon Gepacktes, Bilder, Server-Sent Events und WebSocket bleiben, wie sie sind. Kostet Rechenzeit, und eine Seite, die Geheimnisse neben Eingaben des Besuchers zeigt, sollte es nicht einschalten (BREACH). Fehlt das Feld: aus. |
| `rewrite`, `routes[].rewrite` | Schreibt den Anfang des Pfads auf dem Weg zum Ziel um. `{ "from": "/app", "to": "/" }` macht aus `/app/x` ein `/x`, `{ "from": "/", "to": "/shop" }` setzt `/shop` davor. Nur ganze Teile: `/apple` bleibt. Sperren, `openPaths`, `deniedPaths` und die Pfade der Regeln meinen weiter den aufgerufenen Pfad. Antworten bleiben unberührt, auch `Location`. Jede Pfad-Regel hat ein eigenes Feld und erbt es **nicht**. `null` oder fehlend: der Pfad bleibt. Buchstaben, Ziffern und `._~@:+=,-`, sonst `400`. |
| `blockedCountries`, `allowedCountries` | Länder als ISO-Codes (`"DE"`), für dieses Ziel oder diese TCP-Weiterleitung. Entweder Besucher von dort abweisen oder nur sie zulassen. Beide gefüllt: `400`. **Wer beim Ändern nur eine Liste nennt und sie füllt, stellt um.** Private Adressen kommen immer durch, öffentliche ohne bekanntes Land nur bei `blockedCountries`. Gilt zusätzlich zur Sperre: `openPaths` und `bypassIps` heben es nicht auf. `/.well-known/acme-challenge/<Token>` kommt immer durch. |
| `healthcheckPath`, `healthcheckHost`, `healthcheckStatus` | Was HAProxy fragt und was als gesund gilt. Fehlend oder `null`: `/`, `domains[0]` und `200-499`. Der Pfad ist der, den das Ziel kennt, `rewrite` gilt dafür nicht. `healthcheckHost` ist ein Name oder eine IPv4-Adresse, auf Wunsch mit Port. `healthcheckStatus` sind Codes und Bereiche mit Komma (`200-399,401`). Ohne `healthcheck: true` werden sie nicht gespeichert. |
| `healthcheck` | **Geht nicht, wenn `domains[0]` eine Wildcard ist und `healthcheckHost` fehlt** — `*.kunde.example` ist als Host-Header kein gültiger Name, das Ziel antwortete mit 404 und HAProxy nähme ein funktionierendes Backend aus dem Betrieb. Der Wert wird in dem Fall stillschweigend auf `false` normalisiert, nicht abgelehnt. |
| `backendTls` | Wie HAProxy die Ziele anspricht. **Fehlt oder `"off"`: HTTP**, wie bisher. `"insecure"`: HTTPS, das Zertifikat des Ziels wird nicht geprüft (`ssl verify none`), für selbst signierte wie bei Proxmox (8006) oder TrueNAS. `"verify"`: HTTPS, das Zertifikat muss von einer CA stammen, der das System vertraut, und für die aufgerufene Domain gelten (`ssl verify required ca-file @system-ca`); braucht HAProxy 2.6 oder neuer, sonst `400`. `"ca:<name>"`: wie `"verify"`, aber gegen eine hinterlegte Zertifizierungsstelle statt der CAs des Systems, für Ziele mit Zertifikat aus einer internen CA (`ssl verify required ca-file /etc/haproxy/strix-ca/<name>.pem`); der Name kommt aus `GET /certificate-authorities`, eine nicht hinterlegte Stelle ergibt `409`. Wo geprüft wird, muss das Zertifikat des Ziels für die aufgerufene Domain gelten, oder für den Namen in `backendVerifyHost`. Ohne `backendVerifyHost` geht in allen HTTPS-Fällen die Domain der Anfrage als SNI hinaus (`sni req.hdr(host)`), der Healthcheck bekommt `domains[0]` (`check-sni`). Gilt für alle `servers`; jede Pfad-Regel hat ein eigenes `routes[].backendTls` und erbt es **nicht**. Ein anderer Wert ergibt `400`, ebenso ein HTTPS-Wert zusammen mit `redirect`. |
| `backendVerifyHost` | Der Name, gegen den HAProxy das Zertifikat der Ziele prüft, wenn es nicht die Domain der Anfrage sein soll, etwa `"app01.intern.example"` bei einem Ziel mit Zertifikat aus einer internen CA. **Fehlt, `null` oder leer: die Domain der Anfrage**, wie bisher. HAProxy schickt den Namen dann als SNI (`sni str(<name>)`), auch im Healthcheck (`check-sni <name>`), und prüft das Zertifikat dagegen. Der Host-Header zum Ziel bleibt die Domain der Anfrage. Ein kleingeschriebener Hostname ohne Stern und ohne Port, keine IP-Adresse, sonst `400`. Wirkt nur bei `backendTls` `"verify"` und `"ca:<name>"`; bei `"off"` und `"insecure"` wird er verworfen und nicht gespeichert. Ein Name für alle `servers`; jede Pfad-Regel hat ein eigenes `routes[].backendVerifyHost` und erbt es **nicht**. `GET` liefert das Feld immer (`null` ohne Namen). |
| `sendProxy` | `"v1"` oder `"v2"`: HAProxy nennt den Zielen die Adresse des Besuchers über das PROXY-Protokoll. **Das Ziel muss es erwarten**, sonst beantwortet es keine Anfrage. Websites brauchen es selten, die Adresse steht schon in `X-Forwarded-For`. Fehlt das Feld oder `null`: aus. Jede Pfad-Regel hat ein eigenes `routes[].sendProxy`. |
| `clientCert` | Client-Zertifikate der Besucher (mTLS): `{ "ca": "firma", "required": true, "header": "X-SSL-Client-CN" }`. `ca` ist eine Stelle aus `GET /certificate-authorities`. Mit `required: false` fragt HAProxy danach und lässt auch ohne durch, fehlt die Angabe, gilt Pflicht. `header` ist die Kopfzeile, in der das Ziel den Namen (CN) bekommt, `null`: keine. Strix entfernt sie aus jeder Anfrage. Fehlt das Feld beim Ändern, bleibt es, wie es ist. Nur `null` schaltet ab, jeder andere Wert ohne `ca` ist `400`. Am Ziel der Oberfläche nur mit `required: false`, sonst `409`. Eine zweite Stelle neben einer anderen braucht HAProxy ab 3.4.4, 3.2.23, 3.0.27 oder 2.8.28, sonst `409`. |
| `dnsDomains` | Fehlt → beim DNS-Anbieter wird nichts angefasst. `"auto"` → jede Domain, für die unter `/dns` eine Zone eingerichtet ist. Domains ohne Zone nennt der Lauf in einem Schritt, er gilt trotzdem als gelungen. Eine Liste → genau diese, geschnitten mit `domains`. Fehlt zu einer die Zone, endet der Lauf mit `error` und dem Grund, das Ziel entsteht trotzdem. |
| `dnsHook` | Der DNS-Anbieter für DNS-01, aus `dnsHooks` von `GET /proxies`. DNS-01 gilt bei einer Wildcard und, in einer als intern eingerichteten Installation, bei jeder Domain. Ist genau ein Hook eingerichtet, darf das Feld fehlen. Bei mehreren muss es gesetzt sein, außer jede Domain hat einen CNAME-Weg (`GET /dns/delegations`, [`strix-api.md`](strix-api.md)): dann gilt `dns_delegation` von selbst. |

## Fallen, die Zeit kosten

- **`dnsDomains: "auto"` lässt die Zone selbst aus.** Auf `kunde.example` gehört ein
  A-Eintrag, und den pflegt ein Mensch; ein CNAME auf der Root verdeckte NS und
  MX. Ebenso ausgelassen wird jede Domain ohne eingerichtete Zone. Beides wäre
  sonst ein Schritt mit `ok: false` und setzte den ganzen Lauf auf `error`,
  obwohl der Eintrag steht. Wer den Fehlschlag sehen **will**, nennt die Domains
  einzeln.
- **Der DNS-Eintrag ist ein CNAME auf die Zone selbst.** Er führt nur dann zu
  diesem Server, wenn der A-Eintrag der Zone hierher zeigt. Siehe
  [`dns.md`](dns.md).
- **Eine belegte Domain wird abgewiesen, bevor ein Zertifikat beantragt wird.**
  HAProxy nähme zwei ACLs mit derselben Domain klaglos an und schickte den
  Verkehr an die erste — eine fremde Seite verschwände, ohne dass irgendwo ein
  Fehler steht.
- **Zwei gleichzeitige Schreibvorgänge** laufen
  nacheinander, und wer die Datei zwischendurch von Hand geändert hat, gewinnt:
  der Lauf bricht mit „Die Konfiguration hat sich geändert, seit sie gelesen
  wurde" ab, statt zu überschreiben. Wiederholen ist dann richtig.
- **Ein Wildcard-Zertifikat gehört nicht einem Dienst.** `app.kunde.example` und
  `api.kunde.example` können auf einem `*.kunde.example` liegen. Beim Löschen bleibt es
  deshalb stehen, solange ein anderer Eintrag es braucht — das steht als Schritt
  im Lauf und ist kein Fehler.
- **Umbenennen einer Gruppe gibt es nicht.** Anlegen und Entfernen, sonst nichts.
- **Das Ziel der Oberfläche von Strix bleibt stehen.** `DELETE` darauf, ein
  `PATCH`, das ihm die Domain der Oberfläche nimmt, und `DELETE /scopes` auf
  seine Gruppe enden mit `409`. Vorher `surface` am Eintrag lesen.
- **Ein belegter Port fällt `haproxy -c` nicht auf.** Die Prüfung liest die
  Datei, sie bindet keine Sockets — der Fehlschlag käme erst beim Reload, und
  dann ist die Konfiguration bereits eingesetzt. `POST /streams` prüft das
  vorher und lehnt ab; wer es früher wissen will, fragt
  `GET /streams?port=…`.
- **`allowedSources: []` heißt „von überall".** Bei einem Dienst hinter einem
  Zertifikat ist das der Normalfall, bei einem durchgereichten Port ist es eine
  Entscheidung. Beim Ändern bleibt die Liste, solange das Feld fehlt.
- **Ein Abschnittsname gilt über `frontend`, `backend` und `listen` hinweg.**
  Eine Dienst-ID und eine Stream-Kennung teilen sich denselben Namensraum; die
  zweite von beiden wird mit `409` abgelehnt.
- **`weight: null` ist nicht `weight: 1`.** Wer eine gelesene Zeile
  zurückschickt und dabei `null` in `1` übersetzt, schreibt eine Zahl in jede
  Zeile, in der vorher keine stand.

## Ein Client, der reicht

```ts
const BASE = process.env.STRIX_URL!;      // https://strix.example.com
const TOKEN = process.env.STRIX_TOKEN!;   // strix_…

async function strix<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}/api/internal/haproxy${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
    cache: 'no-store',
  });
  const body = await res.json();
  // Die Meldung ist bereits ein deutscher Satz — durchreichen, nicht ersetzen.
  if (!res.ok || !body.success) {
    throw new Error(body.error ?? `Strix antwortete mit ${res.status}`);
  }
  return body.data as T;
}

/** Wartet, bis der Vorgang durch ist. Wirft, wenn er scheitert. */
async function awaitRun(runId: string, timeoutMs = 21 * 60_000): Promise<Run> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const run = await strix<Run>(`/runs/${runId}`);
    if (run.status !== 'running') {
      if (run.status !== 'success') {
        // Die fehlgeschlagenen Schritte sagen, WAS nicht durchkam — und was
        // vorher schon passiert ist. "error" heißt nicht "nichts passiert".
        const failed = run.steps.filter((s) => !s.ok).map((s) => s.label);
        throw new Error(run.error ?? failed.join(', ') ?? 'Vorgang fehlgeschlagen');
      }
      return run;
    }
    if (Date.now() > until) throw new Error(`Vorgang ${runId} läuft noch nach ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}

export async function createProxyTarget(input: {
  scope: string;
  domains: string[];
  target: string;
}) {
  // Ohne `id`: Strix leitet sie aus domains[0] ab und nennt sie in der Antwort.
  const { runId, serviceId } = await strix<{ runId: string; serviceId: string }>('/services', {
    method: 'POST',
    body: JSON.stringify({
      scope: input.scope,
      domains: input.domains,
      servers: [{ name: '', target: input.target }],
      routes: [],
      lockedDomains: [],
      healthcheck: true,
      dnsDomains: 'auto',
    }),
  });
  return { serviceId, run: await awaitRun(runId) };
}
```

Zwei Dinge daran sind Absicht: das Timeout liegt **über** den 20 Minuten, die
ein Vorgang mit Zertifikat bei einem langsamen DNS-Anbieter dauern darf, und ein
Timeout wirft, ohne aufzuräumen — der Vorgang läuft in Strix weiter, und ihn hier
für gescheitert zu erklären hieße, ihn zweimal zu starten.

## Für den, der die Routen ändert

**Lies das, bevor du eine Route unter `app/api/internal/` anfasst oder anlegst.**

Der Baum ist die einzige Fläche, die an `requireSession` vorbeiläuft und dabei
**schreibt**. Es gibt ihn, damit ein Skript oder ein anderer Dienst ein Ziel
anlegen kann, ohne dass jemand einen Dialog ausfüllt. Die Richtung ist immer
**Aufrufer → Strix**, nie umgekehrt.

### Authentifizierung (`lib/service-auth.ts`)

- **Jede Route unter dem Präfix MUSS mit `requireServiceToken(request)`
  beginnen**, vor `jsonBody` und vor jedem Lesen. Sie benutzt **nicht**
  `requireSession`. „Kommt ohne Anmeldung durch" heißt ausdrücklich nicht „ist
  offen". Das prüft ein Test über alle Routendateien
  (`tests/security/internal-api.test.ts`).
- **Jeder schreibende Handler steht in `idempotent(…)`** (`lib/idempotency.ts`), geprüft
  von `tests/security/idempotency.test.ts`. `onlyOnce` aus der Oberfläche reichte
  nicht: es merkt sich Antworten im Speicher und für Minuten, je Sitzung. Eine
  Pipeline fragt auch nach einem Neustart noch. Die Antworten stehen in
  `api_requests`, je Knoten, und werden täglich geräumt.
- **Das Recht prüft `requireServiceToken`, nicht die Route.** Was jede Route
  verlangt, steht in einer Tabelle (`ROUTES` in `lib/access.ts`). Eine
  Route, die dort fehlt, verlangt „Alles“, auch zum Lesen: eine neue ist nie aus
  Versehen offen. Ein Test liest alle Routendateien und verlangt je Methode eine
  Zeile (`tests/security/access.test.ts`). Ein Argument an der Route wäre
  das, was man bei der nächsten vergisst. Gespeichert wird das Recht in `areas`
  am `ServiceToken` (`null`: „Alles“, so steht es an jedem alten Key). Das Feld
  überträgt der Abgleich schon. `scopes` ist ohne Bedeutung. Ein Wert, den diese
  Fassung nicht kennt, gibt nichts frei.
- **Ein Token kann seine Herkunft nennen** (`allowedIps`, `lib/ip-allow.ts`).
  Leer heißt „von überall": die Bindung ist freiwillig, und eine leere Liste
  als „von nirgendwo" zu lesen machte jedes Token ohne Bindung unbrauchbar.
  Eine Liste, die sich nicht lesen lässt, erlaubt dagegen nichts, und im Log
  steht, welcher Key es ist. Geprüft wird gegen `getClientIP`. Die Ablehnung ist `403` **mit**
  Begründung und nicht `401`: der Aufrufer hat sein Token bereits bewiesen, ihm
  zu sagen, woran es lag, verrät nichts — und ein wortloses 401 ist an dieser
  Stelle die Sorte Fehler, an der jemand eine Stunde sucht, weil er einen
  falschen Schlüssel vermutet. Sie zählt als Fehlversuch und steht im Audit
  (`service_token_ip_rejected`).
- **Kein `requireCsrf`.** Ein CSRF-Token schützt einen Browser mit Cookie; hier
  gibt es weder das eine noch das andere. Der Aufrufer ist ein Programm mit
  einem Bearer-Token und gegen einen fremden Reiter immun.
- **Nur der Hash steht in der Datenbank** (`service_tokens.tokenHash`,
  SHA-256). Der Klartext existiert genau einmal, in der Antwort auf das
  Anlegen. Verloren heißt neu ausstellen. Das Präfix `strix_` ist kein Schmuck:
  Secret-Scanner erkennen Token an ihrer Form, und ein Token ohne Form fällt
  beim versehentlichen Commit niemandem auf. Nachgeschlagen wird über den Hash
  (Index auf `tokenHash`), nicht über einen Vergleich in JavaScript.
- **Zurückziehen setzt `revokedAt`, es löscht nicht.** Ein Audit-Eintrag trägt
  den *Namen* des Dienstes (`serviceActor`), und der ist nur auflösbar, solange
  die Zeile existiert. Gelöscht würde aus „deploy-skript hat diese Domain
  angelegt" nachträglich ein `service:68a3f1c2`.
- **Der Fehlversuchszähler zählt nur Fehlversuche** (20 je Adresse und Stunde,
  danach `429`, `recordFailure` in `lib/rate-limit.ts`): ein Dienst mit hundert
  Aufrufen am Tag hätte sich sonst selbst ausgesperrt. Er übersteht einen
  Neustart. Bei IPv6 zählt das /64 (`rateKey`): ein Anschluss hat mindestens
  eines, mit der vollen Adresse hätte er beliebig viele Versuche. Die Adresse
  kommt aus `getClientIP`, nie aus dem linken `X-Forwarded-For`-Eintrag: der ist vom
  Aufrufer gesetzt, und wer ihn je Versuch dreht, machte den Zähler wirkungslos.
- **`401` für unbekannt und zurückgezogen, mit derselben Meldung.** Ob ein
  Token nie existiert hat oder gesperrt wurde, geht den Aufrufer nichts an.
- **Die Audit-Pflicht gilt den schreibenden Handlern, nicht jeder Datei.** Wer
  schreibt, reicht `serviceActor(service)` in den Lauf (`haproxyActor`), damit
  Historie und Audit den Namen des Tokens tragen. Die lesenden Endpunkte liefern
  nichts Geheimes und werden im Sekundentakt abgefragt — wer einen Lauf pollt,
  schriebe neunzig Zeilen je Vorgang, und ein Protokoll, in dem die Vorgänge
  zwischen ihren eigenen Abfragen untergehen, beantwortet die Frage nicht mehr,
  für die es da ist.

### Die Routen (`lib/haproxy/internal.ts`, `lib/haproxy/api-actions.ts`)

**Die Logik einer Route steht in `lib/haproxy/api-actions.ts`**, nicht in der
Routendatei. Die Route prüft das Token, liest Rumpf und Adresse, baut den Actor
(`haproxyActor(serviceActor(service), request)`) und ruft eine Funktion. Der
MCP-Server ([`mcp.md`](mcp.md)) ruft dieselben Funktionen; eine Änderung an
einer Regel gilt damit für beide.

**Es gibt keinen zweiten Schreibweg.** Die Routen nehmen
denselben Rumpf (`readServiceInput`), prüfen mit derselben Funktion
(`validateCreateInput`), gehen durch dieselbe Vorabprüfung (`precheck*`) und
starten denselben abgekoppelten Lauf (`startHaproxyRun`) wie der Dialog. Ein
eigener Pfad „für Dienste" wäre der, in dem eine Regel fehlt, die man beim
Dialog später ergänzt — und aufgefallen wäre das im Betrieb, nicht hier. Der
einzige Unterschied ist der Actor.

Damit kann ein Aufrufer alles, was der Dialog auch kann — mit **einer**
Ausnahme, und die ist Absicht: die DNS-Zugangsdaten für Wildcards (Grund oben
unter „Was es hier bewusst nicht gibt"). Es ist eine Einrichtung und keine
Nebenwirkung.

Die TCP-Weiterleitungen (`lib/haproxy/streams.ts`) sind ein eigener Zweig und
kein Feld an `/services`: sie haben keine Domain, kein Zertifikat und keinen
DNS-Eintrag, dafür einen Port. **`GET /streams?port=` ist der
Endpunkt, den es sonst nirgends bräuchte**: `haproxy -c` bindet keine Sockets,
ein belegter Port kommt also durch die Prüfung und scheitert erst beim Reload.
Geprüft wird trotzdem auch im Lauf, innerhalb des Locks — die Antwort auf „ist
5432 frei" darf nicht aus einer Momentaufnahme von vorhin kommen.

Fünf Dinge daran sind Entscheidungen und keine Form:

- **Die schreibenden Routen antworten mit einer Lauf-ID, nicht mit dem
  Ergebnis.** DNS, Zertifikat, `haproxy -c` und Reload dauern Minuten; eine
  Route, die darauf wartet, läuft in jedes vernünftige Timeout.
- **Was sich ohne Schreibvorgang beantworten lässt, kommt sofort als Fehler
  zurück**: belegte Dienst-ID (409), fremde Domain (409), fehlende Einrichtung für Zertifikate,
  Wildcard ohne DNS-Hook.
- **`serverId` gibt es, und es darf fehlen** (`resolveProxy`). Die Listen
  (`proxies`, `runs` bei Gruppen, `unreachable`) und das Feld in jeder Antwort
  gehören zur Schnittstelle; sie haben immer genau einen Eintrag. Ohne Angabe
  gilt die lokale Maschine, ein
  unbekannter Wert ist `404` mit den zur Auswahl stehenden — keine leere Liste,
  die sich wie „dort gibt es nichts" liest.
- **`dnsDomains: "auto"` heißt: jede Domain, für die es hier eine Zone gibt**
  (`autoDnsDomains`). Im Dialog wählt der Mensch aus, weil er die Zonen sieht;
  ein Aufrufer sieht sie nicht. Die Zone selbst fällt heraus und ebenso jede
  Domain ohne Zone. Ohne das Feld wird beim DNS-Anbieter nichts angefasst.
- **Ändern ist ein Teil-Patch, im Dialog nicht** (`lib/haproxy/patch.ts`). Der Dialog
  schickt immer alles, weil alles auf dem Bildschirm steht. Ein Aufrufer kennt nie
  jedes Feld, und jedes neue Feld machte den nächsten `PATCH` eines alten Skripts zu
  einem, der etwas wegnimmt. Aus Stand und Rumpf entsteht ein vollständiger Rumpf,
  der durch dieselben Leser und Prüfungen geht wie der des Dialogs. Gerechnet wird
  das zweimal: vor der Antwort und noch einmal im Lauf unter der Sperre (`resolve`),
  gegen das, was dann dasteht. `tests/haproxy/patch.test.ts` geht jedes Feld eines
  Ziels durch und fällt auf, wenn eines dazukommt, das dort fehlt.
