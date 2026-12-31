# Der MCP-Server

`/api/mcp`: Strix als Server für das Model Context Protocol. Damit steuert ein
Sprachmodell (Claude Code, Claude Desktop, claude.ai, jeder andere MCP-Client)
Strix mit denselben Möglichkeiten wie die interne API: den Reverse-Proxy
([Reverse-Proxy-API](reverse-proxy-api.md)) und alles Weitere, was sich
automatisieren lässt, etwa Updates, Sicherung und Einstellungen
([`strix-api.md`](strix-api.md)). Nur als Werkzeuge statt als HTTP-Endpunkte.

Der erste Teil ist die Anleitung für den, der einen Client verbindet. Der
zweite („Für den, der den Server ändert") sagt, warum er so gebaut ist.

## Verbinden

Ein API-Key aus Strix unter **Reverse-Proxy → API und MCP**
(`/reverse-proxy/api`). Es sind **dieselben Keys wie für die API**, es gibt
kein zweites Token-System. Auf derselben Seite steht im Reiter „MCP"
(`?bereich=mcp`) die
Adresse des Endpunkts und für jeden Client die fertige Konfiguration zum
Kopieren.

Die Adresse ist die Adresse von Strix aus den Einstellungen (**Allgemein**,
`publicUrl`) mit `/api/mcp` dahinter, etwa `https://strix.example.org/api/mcp`.
Ist dort nichts eingetragen, zeigt die Seite einen Hinweis statt einer Adresse.

**Claude Code**

```bash
claude mcp add --scope user --transport http strix https://strix.example.org/api/mcp \
  --header "Authorization: Bearer strix_…"
```

`--scope user`, weil ohne Angabe `local` gilt: der Server stünde dann nur im
Ordner, in dem der Befehl lief. Strix ist der Proxy für alle Projekte, der Key
gehört nicht in eine Datei im Repo.

Oder im Projekt als `.mcp.json`, mit dem Key in einer Umgebungsvariablen statt
in der Datei (VS Code und andere Clients mit HTTP-Transport lesen dieselbe
Form):

```json
{
  "mcpServers": {
    "strix": {
      "type": "http",
      "url": "https://strix.example.org/api/mcp",
      "headers": { "Authorization": "Bearer ${STRIX_TOKEN}" }
    }
  }
}
```

**Claude Desktop und claude.ai**: unter Connectors einen eigenen Connector
(„Custom connector") anlegen, als Adresse die von oben, unter „Request
headers" `Authorization: Bearer strix_…`, ohne OAuth. Die Verbindung kommt dann
**aus der Cloud von Anthropic**, nicht vom eigenen Rechner. Daraus folgen zwei
Bedingungen: Strix muss aus dem Internet über HTTPS auf Port 443 erreichbar
sein (eine als „intern" eingerichtete Installation ist es meist nicht), und
eine Adressliste am Key muss die Adressen von Anthropic enthalten oder leer
sein.

**Clients, die nur lokale Server starten** (etwa über
`claude_desktop_config.json`): über die Brücke `mcp-remote`, die Node.js
braucht.

```json
{
  "mcpServers": {
    "strix": {
      "command": "npx",
      "args": ["mcp-remote", "https://strix.example.org/api/mcp", "--header", "Authorization:${STRIX_AUTH}"],
      "env": { "STRIX_AUTH": "Bearer strix_…" }
    }
  }
}
```

Das Leerzeichen steht in `env` und nicht in `args`, weil einige Clients
Leerzeichen in Argumenten nicht maskieren (steht so in der README von
`mcp-remote`).

### Was ein Key darf

**Was sein Recht hergibt**, dasselbe wie bei der API ([`reverse-proxy-api.md`](reverse-proxy-api.md),
„Rechte“): „Nur lesen“ zeigt dem Client nur lesende Werkzeuge, „Reverse-Proxy“ die für
Ziele, TCP, Gruppen, Zertifikate, Läufe und DNS-Zonen, „Alles“ jedes, also auch
Updates (auch von Strix selbst), Neustart von HAProxy, Sicherungen und Einstellungen. Was ein
Key nicht darf, sieht der Client gar nicht: ein Modell probiert sonst Werkzeuge,
die doch abgelehnt werden. Ein neues Werkzeug nennt seinen Bereich (`area` in
`lib/mcp/tools.ts`), ohne Angabe sieht es ein Key für den Reverse-Proxy nicht. Empfohlen
ist ein eigener Key für MCP: dann steht im Protokoll und in der Liste der
Vorgänge, was über ein Sprachmodell kam, und er lässt sich zurückziehen, ohne
ein Deploy-Skript zu treffen.

Alles, was für einen Key gilt, gilt hier unverändert (`lib/service-auth.ts`):
Bindung an Adressen (`403` mit Begründung), 20 Fehlversuche je Adresse und
Stunde (`429`), zurückgezogen heißt `401`.

## Die Werkzeuge

| Werkzeug | Art | Was es tut |
|---|---|---|
| `get_proxy` | lesen | das eine HAProxy: Gruppen, DNS-Hooks, `acmeReady`. Der Einstieg |
| `list_services`, `get_service` | lesen | Ziele, gefiltert über Gruppe oder exakte Domain |
| `create_service` | schreiben | Ziel anlegen → `runId`, `serviceId`. Mit `botCheck` (Bot-Prüfung am Ziel) und `guardExempt` (Fehler des Ziels zählen nicht als auffälliges Verhalten). `lockUsers` und `lockGroups` beschränken die gesperrten Domains auf Konten und Benutzergruppen von Strix, `openPaths`, `bypassIps` und `deniedPaths` sind die Ausnahmen davon, `portalUsers` und `portalGroups` lassen angemeldete Adressen durch, `userHeaders` gibt dem Ziel den angemeldeten Benutzer mit. `servers[].backup` ist eine Reserve, `rewrite` schreibt den Anfang des Pfads um, `compression` packt Textantworten, `blockedCountries` oder `allowedCountries` regeln die Länder, `healthcheckPath`, `healthcheckHost` und `healthcheckStatus` den Healthcheck. `customBackend` und `customFrontend` sind eigene HAProxy-Zeilen, nur mit „Alles“ |
| `preview_service` | lesen | eigene Zeilen von HAProxy prüfen lassen und den Unterschied zeigen, ändert nichts, trotzdem nur mit „Alles“: die Meldungen von HAProxy können Inhalte von Dateien nennen |
| `update_service` | schreiben | Ziel ändern, **Teil-Patch** → `runId`. Was fehlt, bleibt, was gesendet wird, gilt, auch `null` und die leere Liste ([`reverse-proxy-api.md`](reverse-proxy-api.md), „`PATCH /services/<id>`“) |
| `delete_service` | schreiben | Ziel entfernen, DNS nur mit `removeDns: true` → `runId` |
| `list_streams`, `get_stream` | lesen | TCP-Weiterleitungen |
| `check_port` | lesen | ist der Port frei |
| `check_target` | lesen | ob unter einer Adresse etwas antwortet, von HAProxy aus gesehen, und ob es HTTPS spricht |
| `create_stream`, `update_stream`, `delete_stream` | schreiben | TCP-Weiterleitungen → `runId`. `update_stream` ist ein Teil-Patch wie `update_service`. Reserve, Länder und angemeldete Adressen wie beim Ziel |
| `get_portal` | lesen | Captive Portal: Seite, Einträge mit angemeldeten Adressen, Freischaltungen, mit `dns` auch die Namen für IPv4 und IPv6 |
| `set_portal`, `delete_portal`, `delete_portal_grants` | schreiben | Portal einrichten, ändern, entfernen → `runId`; Freischaltungen beenden |
| `create_scope`, `delete_scope` | schreiben | Gruppen → `runs` |
| `get_proxy_settings` | lesen | HTTPS-Zeilen, Zugriffsschutz (`protection`) und Schutzregeln (`shield`) |
| `update_proxy_settings` | schreiben | Teil-Patch der Einstellungen → `runId`. Einzelne Adressen und Länder sperren `addBlockedIps`, `removeBlockedIps`, `addBlockedCountries` und `removeBlockedCountries`, nur bestimmte Länder zulassen `allowedCountries`, ausnehmen `shield.addFreePaths` und `shield.addFreeIps`. `shield` sind die Schutzregeln, darin `probes` und `ban` (Angriffsmuster), `guard` (auffälliges Verhalten), `lists` (Sperrlisten), `checks` (VPN, Tor, Rechenzentren prüfen statt sperren) und `bot`. Mit `409` abgelehnt, solange experimentelle Funktionen ausgeschaltet sind |
| `get_run` | lesen | Stand eines Laufs, mit `waitSeconds` bis 50 s wartend |
| `list_runs` | lesen | die Historie, gefiltert |
| `list_certificates` | lesen | was Strix ausgestellt hat, samt „benutzt von" |
| `get_system_status` | lesen | die Übersicht: Container, Zertifizierungsstelle, Ziele ohne Backend, Zertifikate, Updates |
| `get_traffic_stats` | lesen | Summen und meistbesuchte Ziele aus der Statistik |
| `list_dns_zones` | lesen | angebundene Zonen und ob ihr Zugang gerade geht |
| `list_dns_delegations`, `check_dns_delegation` | lesen | Domains, deren Zertifikate über einen CNAME geprüft werden, je mit dem Eintrag und was noch fehlt |
| `create_dns_delegation`, `delete_dns_delegation` | schreiben | einen CNAME-Weg einrichten (Ziel: angebundene Zone oder acme-dns-Server) und entfernen. Den CNAME legt ein Mensch beim Anbieter an |
| `get_updates` | lesen | Stand je Bestandteil, letzte Läufe; `check: true` fragt vorher die Registries |
| `start_update` | schreiben | Update von `haproxy` oder `strix` → `runId` |
| `get_update_run` | lesen | Stand eines Update-Laufs, mit `waitSeconds` |
| `get_backup` | lesen | Einstellungen, Läufe, Archive der Sicherung |
| `update_backup_settings` | schreiben | Teil-Patch der Sicherung |
| `start_backup` | schreiben | Sicherung jetzt → `runId` |
| `get_backup_run` | lesen | Stand eines Sicherungslaufs, mit `waitSeconds` |
| `get_sync` | lesen | Abgleich zwischen Knoten: Rolle, Folgeknoten mit Zustand, Läufe |
| `start_sync` | schreiben | „Jetzt abgleichen", nur auf einem Hauptknoten → `runId` |
| `get_sync_run` | lesen | Stand eines Laufs des Abgleichs, mit `waitSeconds` |
| `get_settings` | lesen | Einstellungen von Strix und Stand des Mailversands |
| `update_settings` | schreiben | Teil-Patch, mit `experimental` und `enterprise` (Listen von Funktionen, `true` für alle, `false` für keine). Was in `experimental` fehlt, geht aus HAProxy und behält seine Einstellungen, `runId` nur bei Bedarf. Ohne Adresse, `oidcReturnHost`, SMTP-Server (`smtpHost`, `smtpPort`, `smtpSecurity`, `smtpUser`) und SMTP-Passwort. Wer den Server umstellt, bekommt die Mails zum Zurücksetzen eines Passworts, also ein Konto. |
| `update_certificate_settings` | schreiben | Herkunft der Zertifikate, ACME-Server, ohne EAB |
| `send_test_mail` | schreiben | Testmail an eine Adresse |
| `check_address` | lesen | Prüfung einer neuen Adresse für Strix |
| `get_haproxy_container` | lesen | Container von HAProxy, auf Wunsch mit Ausgabe |
| `restart_haproxy` | schreiben | Neustart des Containers |
| `get_haproxy_log` | lesen | letzte Zeilen des Logs, gefiltert |
| `list_rejections` | lesen | wer zuletzt abgewiesen wurde und warum, je Adresse und Grund |
| `list_visitor_origins` | lesen | woher die Besucher der letzten 24 Stunden kamen: Suchmaschine, iCloud Privat-Relay, Tor, VPN, Rechenzentrum, eigenes Netz, übrige |
| `list_audit_log` | lesen | das Protokoll: wer was wann getan hat, gefiltert, geblättert über `before` und `after` |
| `delete_certificate` | schreiben | übriges ausgestelltes Zertifikat entfernen |
| `reissue_certificate` | schreiben | nie ausgestellten Antrag erneut stellen → `runId` |
| `list_certificate_authorities` | lesen | hinterlegte Zertifizierungsstellen für die Prüfung der Ziele und der Client-Zertifikate, mit Sperrliste und „benutzt von" |
| `upload_certificate_authority`, `delete_certificate_authority` | schreiben | Zertifizierungsstelle oder nur ihre Sperrliste hinterlegen oder ersetzen, entfernen |
| `get_base_config_diff`, `apply_base_config` | lesen, schreiben | Abgleich mit der Grundkonfiguration, Auswahl übernehmen |
| `update_base_settings` | schreiben | Fristen und älteste TLS-Version für alle Ziele anpassen |
| `list_config_versions`, `get_config_version_diff` | lesen | gespeicherte Fassungen von `haproxy.cfg`, Unterschied einer Fassung zu heute, Hashes und Schlüssel als `***` |
| `restore_config_version` | schreiben | eine Fassung zurückholen → `runId` |
| `get_error_pages`, `redeploy_error_pages` | lesen, schreiben | Fehlerseiten, im gespeicherten Design neu schreiben |
| `get_geoip`, `refresh_geoip`, `set_geoip_auto_refresh` | lesen, schreiben | Tabellen der Länder und Netzbetreiber |

Welche Route zu welchem Werkzeug gehört:

| Bereich | API-Route (`/api/internal/…`) | MCP-Werkzeug |
|---|---|---|
| Reverse-Proxy | `haproxy/proxies`, `services`, `streams`, `scopes`, `settings`, `runs` | `get_proxy` bis `list_runs` |
| Adresse eines Ziels prüfen | `GET haproxy/target-check?target=` | `check_target` |
| Zertifikate | `GET`/`DELETE haproxy/certificates`, `POST haproxy/certificates/issue` | `list_certificates`, `delete_certificate`, `reissue_certificate` |
| Zertifizierungsstellen | `GET`/`POST`/`DELETE haproxy/certificate-authorities` | `list_certificate_authorities`, `upload_certificate_authority`, `delete_certificate_authority` |
| Systemstatus | `GET system` | `get_system_status` |
| Überwachung | `GET health`, `GET metrics` | keins: für Werkzeuge, die Statuscode oder Prometheus-Text lesen. Die Daten dahinter liefert `get_system_status` |
| Statistik | `GET haproxy/stats` | `get_traffic_stats` |
| DNS | `GET dns/zones` | `list_dns_zones` |
| CNAME-Wege | `GET`/`POST dns/delegations`, `GET`/`DELETE dns/delegations/<id>` | `list_dns_delegations`, `create_dns_delegation`, `check_dns_delegation`, `delete_dns_delegation` |
| Updates | `GET updates` (`?check=1`), `POST updates/<component>`, `GET updates/runs/<id>` | `get_updates`, `start_update`, `get_update_run` |
| Sicherung | `GET`/`PATCH`/`POST backup`, `GET backup/runs/<id>` | `get_backup`, `update_backup_settings`, `start_backup`, `get_backup_run` |
| Abgleich zwischen Knoten | `GET`/`POST sync`, `GET sync/runs/<id>` | `get_sync`, `start_sync`, `get_sync_run` |
| Einstellungen | `GET`/`PATCH settings`, `PUT settings/certificates` | `get_settings`, `update_settings`, `update_certificate_settings` |
| Benachrichtigungen | `POST mail/test` (Stand in `GET settings`) | `send_test_mail` |
| Adresse von Strix | `GET settings/address?domain=` | `check_address` |
| HAProxy-Container | `GET`/`POST system/haproxy` | `get_haproxy_container`, `restart_haproxy` |
| Log | `GET haproxy/log` | `get_haproxy_log` |
| Abgewiesene Anfragen | `GET haproxy/rejections` | `list_rejections` |
| Herkunft der Besucher | `GET haproxy/origins` | `list_visitor_origins` |
| Protokoll | `GET audit` | `list_audit_log` |
| Grundkonfiguration | `GET`/`POST`/`PATCH haproxy/base-config` | `get_base_config_diff`, `apply_base_config`, `update_base_settings` |
| Fassungen | `GET haproxy/versions`, `GET haproxy/versions/<id>`, `POST haproxy/versions/<id>/restore` | `list_config_versions`, `get_config_version_diff`, `restore_config_version` |
| Fehlerseiten | `GET`/`POST haproxy/error-pages` | `get_error_pages`, `redeploy_error_pages` |
| GeoIP | `GET`/`PATCH geoip`, `POST geoip/refresh` | `get_geoip`, `set_geoip_auto_refresh`, `refresh_geoip` |

Jedes Werkzeug trägt die Hinweise der Spezifikation: `readOnlyHint` bei den
lesenden, `destructiveHint` bei Ändern und Entfernen, `openWorldHint` dort, wo
ein Lauf beim DNS-Anbieter oder bei Let's Encrypt etwas anfasst. Ein Client
fragt vor einem schreibenden Werkzeug nach, wenn er so eingestellt ist.

Die Regeln eines Feldes stehen in der Beschreibung des Werkzeugs, auf
Englisch, weil ein Sprachmodell sie liest. Ausführlich und auf Deutsch stehen
sie in [`reverse-proxy-api.md`](reverse-proxy-api.md), „Die Felder eines
Eintrags".

## Für den, der den Server ändert

**Lies das, bevor du `lib/mcp/`, `app/api/mcp/`, `app/api/internal/`,
`lib/haproxy/api-actions.ts` oder eine der `*-actions.ts` anfasst.**

### Keine eigene Logik in den Werkzeugen

Jedes Werkzeug ruft eine Funktion, die auch eine Route ruft:

- `lib/haproxy/api-actions.ts` für alles, was die Reverse-Proxy-API kann. Bis
  zum MCP-Server stand diese Logik in den Routendateien unter
  `app/api/internal/haproxy/`. Sie ist umgezogen, damit es nicht zwei Kopien
  gibt: eine Kopie wäre die Stelle, an der eine Schutzregel fehlt (Ziel der
  Oberfläche, Vorabprüfung, Abgleich der DNS-Domains), die man an der Route
  später ergänzt. Die Routen prüfen jetzt das Token, lesen Rumpf und Adresse
  und rufen eine Funktion. Die Antworten der API sind dabei Feld für Feld
  dieselben geblieben.
- `systemOverview()` (Übersicht), `readStatsOverview()`
  (`lib/haproxy/stats-overview.ts`, Statistik), `checkZones()`
  (`lib/dns/zone-check.ts`, DNS) und `readAuditLog()`
  (`lib/audit-log/read.ts`, Protokoll). Die beiden letzten standen vorher in ihren
  Routen und sind aus demselben Grund herausgezogen.
- Für alles außerhalb des Reverse-Proxys je Bereich eine Datei:
  `lib/updates/actions.ts`, `lib/backup/actions.ts`, `lib/settings-actions.ts`,
  `lib/haproxy/certificate-actions.ts`, `lib/haproxy/maintenance-actions.ts`
  (Grundkonfiguration, Fehlerseiten), `lib/haproxy/config-versions.ts`
  (Fassungen), `lib/haproxy/log-read.ts`,
  `lib/system/haproxy-container.ts`, `lib/geoip/actions.ts`. Die Logik stand in
  den Routen hinter der Oberfläche (`app/api/updates/`, `app/api/backup/`, …);
  sie ist herausgezogen, und die Routen der Oberfläche, die der internen API
  und die Werkzeuge rufen dieselbe Funktion. **Eine schreibende Funktion
  schreibt ihr Protokoll selbst**, damit kein Weg ohne Zeile im Audit bleibt.
  Was ein Key nicht darf, lehnt die Funktion ab und nicht die Route
  (`readServiceSettingsInput`, `allowEab`, `allowUploaded`).

Wer an einer API-Route etwas ändert, ändert es in der Funktion, und der
MCP-Server hat es mit. Wer ein Werkzeug braucht, das es als Funktion noch
nicht gibt, legt die Funktion an, dann die Route unter `/api/internal`, dann
das Werkzeug. **Kein Werkzeug ohne Route**: ein Key soll über MCP nicht mehr
dürfen als über HTTP.

Die Übersichten (`get_updates`, `get_backup`) lassen die Schritte der Läufe
weg (`runSummary`), damit die Antwort für ein Modell klein bleibt. Die
Schritte eines Laufs liefern `get_update_run` und `get_backup_run`.

### Was es bewusst nicht gibt

Gilt für API und MCP gleich; die Funktionen lehnen es ab, nicht die Werkzeuge.

| Bereich | Warum nicht |
|---|---|
| Geheimnisse anlegen oder ausgeben: DNS-Tokens (Zonen anbinden, Token tauschen), DNS-Zugangsdaten für Wildcards, SMTP-Passwort, EAB-Schlüssel, Sicherungsschlüssel, API-Keys erzeugen | Ein Geheimnis gehört nicht in den Verlauf eines Sprachmodells und nicht in ein Skript. Gelesen wird nur, ob es gesetzt ist (`smtpPassSet`, bei der Sicherung `encrypted`). Den Sicherungsschlüssel zu entfernen geht aus demselben Grund nicht: danach lägen die Sicherungen wieder im Klartext im Ordner. Zu den Wildcard-Zugangsdaten außerdem [`reverse-proxy-api.md`](reverse-proxy-api.md), „Was es hier bewusst nicht gibt“. |
| Den Text einer Fassung von `haproxy.cfg` ausgeben | Darin stehen Hashes und Cookie-Werte der Passwortsperren. Den Unterschied zu heute gibt es (`get_config_version_diff`), mit `***` an ihrer Stelle. |
| Kanäle der Benachrichtigungen (Slack, Webhook und andere) | Adresse und Token sind Geheimnisse, und wer einen Kanal anlegt, bekommt ab dann jede Meldung. Ein gestohlener Key könnte sie so mitlesen oder den Kanal entfernen, der ihn verrät. Siehe [`betrieb.md`](betrieb.md), „Kanäle“. |
| Zertifikate hochladen, hochgeladene entfernen | Der private Schlüssel stünde im Rumpf oder im Verlauf. Und was die API nicht hochladen kann, soll sie nicht löschen, weil sie es nicht zurückbringt. Ausgestellte Zertifikate entfernen geht (`delete_certificate`), aber nur, wenn kein Ziel sie hält. Zertifizierungsstellen für die Prüfung der Ziele gehen dagegen (`upload_certificate_authority`): in ihrer Datei steht kein Schlüssel, ein privater wird abgelehnt, und ein Key kann ein Ziel ohnehin auf „nicht prüfen" stellen. |
| Sicherung oder HAProxy ohne Strix herunterladen | In beiden Archiven liegen private Schlüssel, und die Oberfläche verlangt dafür das Passwort eines Menschen. |
| Sicherung zurückspielen | Die Oberfläche verlangt dafür das Passwort eines Menschen, und ein Key hat keins. Das Zurückspielen ersetzt die Datenbank samt Konten und API-Keys (der Key, der es auslöst, ist danach womöglich ungültig) und startet Strix neu. Wer zurückspielt, sieht vorher in der Oberfläche, was im Archiv steht. Sichern, Einstellungen und Läufe gehen. |
| Adresse von Strix ändern (Umzug) | Er ändert die Adresse, über die API und MCP selbst erreichbar sind, und löscht alle Passkeys. Den Stand eines laufenden Umzugs liest die API auch nicht: wer ihn liest, gibt das alte Ziel zum Entfernen frei, und das soll das Fenster tun, das umzieht. Die Prüfung einer neuen Domain geht (`check_address`), die aktuelle Adresse steht in `get_settings`. |
| Benutzer, Passwörter, zweiter Faktor, Passkeys, Konto, Benutzergruppen, Anbieter für die Anmeldung samt der Domain für die Rückkehr (`oidcReturnHost`) | Ein Key ist kein Mensch. Wer einen Anbieter eintragen oder eine Benutzergruppe erweitern kann, lässt darüber herein, wen er will. Wer über einen Key Konten anlegen oder Passwörter setzen könnte, hätte aus einem zurückziehbaren Schlüssel einen Zugang gemacht, der nach dem Zurückziehen bleibt. |
| Design der Fehlerseiten, Darstellung (Logo, Farben) | Gestaltung mit Vorschau und Datei-Upload, keine Automatisierung. Die Fehlerseiten im gespeicherten Design neu schreiben geht (`redeploy_error_pages`). |
| GeoIP-Tabelle hochladen oder zurücksetzen | Der Upload ist eine Datei von 4,5 MB für Server ohne Zugang nach außen, das Zurücksetzen der Weg zurück nach einem falschen Upload. Erneuern und der Schalter gehen. |
| Konfiguration importieren | Einmalige Übernahme einer fremden `haproxy.cfg` mit Vorschau, die ein Mensch durchsieht. |
| Ein HAProxy vom Host übernehmen, die Probe auf anderen Ports beenden | Geschieht einmal und mit einer Vorschau, die ein Mensch durchsieht. Das Archiv trägt private Schlüssel. Ob eine Probe läuft, steht in `get_proxy` (`trialPorts`). |
| Protokoll: Aufbewahrung, Weiterleitung an ein SIEM, Testnachricht, Export | Das Protokoll ist die Stelle, an der man nachliest, was ein gestohlener Key getan hat. Ein Key, der die Aufbewahrung kürzen oder die Weiterleitung umbiegen könnte, räumte hinter sich auf. Der Wert der Kopfzeile eines HTTP-Endpunkts ist außerdem ein Geheimnis. Lesen geht (`list_audit_log`), siehe [`protokoll.md`](protokoll.md). |
| Fehlgeschlagene Läufe als gesehen markieren | Ein Zustand der Anzeige in der Oberfläche, kein Zustand des Proxys. |
| Schutzregeln: wer gerade gesperrt ist oder abgewiesen wurde, eine Sperre auf Zeit aufheben, die Sperrlisten sofort holen | Dafür gibt es keine Route unter `/api/internal`, also auch kein Werkzeug. Die Regeln selbst ändert `update_proxy_settings`, die Listen holt Strix täglich. Einen von Hand geänderten Block ersetzt das Werkzeug nicht (`shield: null`), die API nur mit `replace: true`. Siehe [`schutzregeln.md`](schutzregeln.md). |
| Live-Kennzahlen (Sekundenwerte) | Noch nicht: daran wird parallel gearbeitet. `get_traffic_stats` liefert die gespeicherte Zeitreihe. |
| Einrichtungsassistent | Läuft einmal, vor dem ersten Key. |
| Abgleich zwischen Knoten: Rolle, Kopplungsschlüssel, Folgeknoten eintragen und entfernen | Der Kopplungsschlüssel ist ein Geheimnis, mit dem sich die Konfiguration samt Zertifikaten und die Konten eines Knotens ersetzen lassen. Und wer die Rolle umstellt, entscheidet, welcher Knoten den anderen überschreibt. Lesen und „Jetzt abgleichen" gehen (`get_sync`, `start_sync`). Siehe [`hochverfuegbarkeit.md`](hochverfuegbarkeit.md). |

**Eine Delegation anzulegen geht trotzdem**, auch zu einem acme-dns-Server: dessen Zugang
vergibt der Server an Strix, er steht weder im Aufruf noch in der Antwort. Und sie öffnet allein
nichts: erst der CNAME, den ein Mensch beim Anbieter anlegt, gibt ihr eine Domain. Verlangt ist
„Alles“.

### Anmeldung (`app/api/mcp/route.ts`)

- **Dasselbe Token wie die API, kein OAuth.** Ein zweites Token-System hieße
  zwei Seiten zum Zurückziehen, und das eine, das man vergisst. OAuth bräuchte
  einen Autorisierungsserver in Strix für einen Zugang, den ein Mensch ohnehin
  einmal einträgt. Die Clients, um die es geht, können einen festen
  `Authorization`-Header schicken.
- **`requireServiceToken(request)` steht als Erstes im POST**, wie unter
  `/api/internal`. Das prüft `tests/security/mcp-api.test.ts`.
- **Der Actor entsteht in der Route** (`haproxyActor(serviceActor(service),
  request)`) und geht über den `ToolContext` an jedes schreibende Werkzeug.
  Historie und Audit tragen damit den Namen des Tokens, genau wie bei der API.
  Lesende Werkzeuge schreiben kein Audit, aus demselben Grund wie die lesenden
  Routen: `get_run` wird gepollt.
- **Ein 401 trägt `WWW-Authenticate: Bearer realm="Strix"`**, ohne
  `resource_metadata`. Ein Client, der das liest, weiß, dass er ein Token
  schicken soll, und sucht keinen Autorisierungsserver, den es nicht gibt.

### Transport

- **Das offizielle SDK** (`@modelcontextprotocol/sdk`) mit
  `WebStandardStreamableHTTPServerTransport`: der Transport für Web-Standard
  `Request`/`Response`, also genau das, was ein Route Handler von Next.js
  bekommt und zurückgibt. Die Node-Variante (`StreamableHTTPServerTransport`)
  will `IncomingMessage`/`ServerResponse` und passt nicht. Eine eigene
  JSON-RPC-Umsetzung war damit nicht nötig.
- **Zustandslos.** Je POST entstehen `McpServer` und Transport neu
  (`sessionIdGenerator: undefined`) und werden nach der Antwort geschlossen.
  Eine Sitzung im Speicher hielte nach einem Neustart von Strix nichts mehr,
  wovon der Client etwas wüsste, und ein Server, der den Actor eines anderen
  Tokens festhält, wäre die eine Stelle, an der ein Aufruf unter fremdem Namen
  ins Audit gerät.
- **JSON statt SSE** (`enableJsonResponse: true`). Kein Werkzeug schickt
  Zwischenstände. Was lange dauert, ist ein Lauf mit `runId`, und den fragt
  `get_run` ab.
- **`GET` und `DELETE` antworten mit `405`.** Die Spezifikation erlaubt das für
  einen Server ohne Strom vom Server zum Client und ohne Sitzung.

### Antworten und Fehler

- **Ergebnisse sind eingerücktes JSON als Text**: dieselben Objekte wie bei der
  API. Schreibende Werkzeuge hängen `next` an, einen Satz, der dem Modell sagt,
  dass es `get_run` fragen soll.
- **Eine Ablehnung der Bibliothek ist ein Ergebnis mit `isError`**, kein
  Protokollfehler: `Error 409: …`. Nur so liest das Modell die Meldung und
  kann darauf reagieren (andere ID, erst `check_port`). Protokollfehler bleiben
  für ein unbekanntes Werkzeug und kaputtes JSON-RPC. Ein unbekannter Fehler
  nennt wie bei der API nur eine Kennung, der Text steht im Log.
- **Die Meldungen sind englisch**, solange der Client kein
  `Accept-Language` schickt (`lib/mcp/locale.ts`). Ein MCP-Client hat weder
  Sitzung noch Cookie, und die Regel der Routen (ohne Kopfzeile Deutsch) gäbe
  einem Modell mit englischen Werkzeugbeschreibungen deutsche Fehler.
- **`get_run` wartet höchstens 50 Sekunden** (`waitSeconds`). Das liegt unter
  dem üblichen Timeout eines Werkzeugaufrufs in den Clients. Ein ganzer Lauf
  mit Zertifikat dauert meist unter fünf, bei einem langsamen DNS-Anbieter bis
  zu 20 Minuten; das Modell fragt dann mehrmals.

### Die Schemas

Die Schemas (`zod`, im SDK zu JSON Schema umgewandelt) prüfen nur die Form:
Typen, Pflichtfelder, Aufzählungen wie `balance` und `backendTls` (dieselbe
Prüfung `isBackendTls` wie in `validateCreateInput`, am Ziel und an jeder
Pfad-Regel: die drei festen Werte oder `ca:<name>`). `backendVerifyHost` ist
dort ein Text oder `null`; ob er ein Hostname ist, sagt die Bibliothek. Was eine gültige Domain oder
ein freier Port ist, entscheidet die Bibliothek, mit derselben Meldung wie bei
der API. Zwei Regelwerke für dieselbe Eingabe laufen auseinander.

Zwei Abbildungen sind Absicht:

- `update_service` und `update_stream` nehmen `id` (die aktuelle) und `newId`
  (nur zum Umbenennen). In der API ist das der Pfad und das Feld `id` im
  Rumpf; ein Modell verwechselt die beiden leichter als zwei Namen.
- Ein fehlendes `passwordLock` bleibt fehlend und wird nicht zu `null`: fehlt
  es, bleibt die Art der Sperre, `null` stellt auf Adressen um (`allowedIps`).

`serverId` gibt es in den Werkzeugen nicht. Strix verwaltet genau ein HAProxy,
und ein Parameter, der nur einen Wert kennt, ist für ein Modell eine Frage zu
viel.

### Tests

- `tests/mcp/route.test.ts`: ein echter JSON-RPC-Ablauf (initialize,
  notifications/initialized, ping, tools/list, tools/call) gegen den
  Route-Handler, Anmeldung und Bibliothek ersetzt.
- `tests/mcp/tools.test.ts`: Namen, Hinweise, welche Werkzeuge schreiben, dass
  jedes davon den Actor weiterreicht, das Warten in `get_run`,
  `get_update_run` und `get_backup_run`, und dass `update_settings` weder
  Adresse noch SMTP-Passwort kennt.
- `tests/mcp/actions.test.ts`: die gemeinsamen Funktionen, soweit sie einem
  Key etwas verweigern (Adresse, SMTP-Passwort, EAB, hochgeladene
  Zertifikate) und den Bestandteil eines Updates prüfen.
- `tests/security/internal-updates-api.test.ts`: Updates und Sicherung über
  die API laufen unter dem Namen des Keys.
- `tests/security/mcp-api.test.ts`: Reihenfolge der Anmeldung in der Route.

Ein echter Lauf (Zertifikat, Reload) braucht HAProxy und eine Zertifizierungsstelle und geht nur
im Stack.
