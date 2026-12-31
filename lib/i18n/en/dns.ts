import type { Dictionary } from './index';

/** Die DNS-Anbieter, ihre Zugänge und die Delegation der Prüfung (`lib/dns/`, `components/dns/`). */
export const dns: Dictionary = {
  "{provider} hat nicht rechtzeitig geantwortet.": "{provider} did not respond in time.",
  "{provider} ist nicht erreichbar.": "{provider} cannot be reached.",
  "Dafür braucht es die Domain und den Zugang zu Ihrem DNS-Anbieter, meist einen API-Token.":
    "You need the domain and access to your DNS provider, usually an API token.",
  "Der Zugang wird sofort bei {provider} geprüft und verschlüsselt gespeichert.":
    "The access is checked with {provider} right away and stored encrypted.",
  "Zugang für „{name}“": "Access for “{name}”",
  "Der bisherige Zugang wird ersetzt, sobald der neue diese Zone erreicht.":
    "The current access is replaced as soon as the new one reaches this zone.",
  "Einen CNAME-Eintrag anlegen": "Create a CNAME record",
  "Einmal eintragen, danach stellt Strix Zertifikate von selbst aus.":
    "Add it once, then Strix issues certificates on its own.",
  "Zertifikate ohne DNS": "Certificates without DNS",
  "Der CNAME-Weg ließ sich nicht entfernen.": "The CNAME path could not be removed.",
  "Mit einem CNAME-Eintrag oder ganz ohne DNS": "With a CNAME record or without DNS",
  "Strix speichert den Zugang verschlüsselt.": "Strix stores the access encrypted.",
  "Damit stellt Strix Zertifikate aus und legt die DNS-Einträge Ihrer Ziele an.":
    "Strix uses it to issue certificates and to create the DNS records of your targets.",
  "Andere Domain oder anderes Ziel": "Different domain or destination",
  "Über den CNAME-Eintrag. Erneuert sich von selbst.": "Through the CNAME record. Renews on its own.",
  "Über Port 80, Wildcards über den CNAME-Eintrag.": "Through port 80, wildcards through the CNAME record.",
  "über den CNAME-Eintrag": "through the CNAME record",
  "Bitte wählen Sie die Zone, in die der Eintrag zeigen soll.":
    "Please choose the zone the record should point to.",
  "Der Eintrag ließ sich nicht vorbereiten.": "The record could not be prepared.",
  "Der Eintrag gilt für diese Domain und die Wildcard darunter. Eine einzelne Domain eine Ebene tiefer braucht ihren eigenen.":
    "The record covers this domain and the wildcard below it. A single domain one level down needs its own.",
  "Gilt für {domain} und *.{domain}.": "Covers {domain} and *.{domain}.",
  "Wohin der Eintrag zeigt": "Where the record points",
  "Am Ziel setzt Strix bei jeder Prüfung einen kurzlebigen Eintrag. Am einfachsten ist eine Zone, die unter „DNS“ schon angebunden ist.":
    "At the destination, Strix sets a short-lived record for every check. The easiest choice is a zone already connected under “DNS”.",
  "Angebundene Zone": "Connected zone",
  "acme-dns-Server": "acme-dns server",
  "Zone": "Zone",
  "Ein kleiner Nameserver, der nur die Einträge für Zertifikate führt. Es gibt ihn als Container joohoi/acme-dns, er braucht Port 53 aus dem Internet.":
    "A small nameserver that only holds the records for certificates. It is available as the container joohoi/acme-dns and needs port 53 open to the internet.",
  "Eigener": "Your own",
  "Öffentlicher": "Public",
  "Adresse des Servers": "Server address",
  "Ohne HTTPS kann jeder auf dem Weg den Zugang mitlesen und Zertifikate für die Domain ausstellen lassen.":
    "Without HTTPS, anyone along the way can read the access and have certificates issued for the domain.",
  "Wer {server} betreibt, könnte Zertifikate für {domain} ausstellen lassen. Zum Ausprobieren reicht er. Sonst nehmen Sie einen eigenen Server.":
    "Whoever runs {server} could have certificates issued for {domain}. It is fine for trying things out. Otherwise use your own server.",
  "Ihre Domain": "your domain",
  "Eintrag anzeigen": "Show record",
  "Der Eintrag ließ sich nicht prüfen.": "The record could not be checked.",
  "Legen Sie diesen Eintrag einmal an, dort, wo Sie {domain} verwalten.":
    "Create this record once, wherever you manage {domain}.",
  "Viele Anbieter hängen die Domain selbst an. Dann gehört in das Feld nur der Teil davor, meist _acme-challenge.":
    "Many providers append the domain themselves. In that case enter only the part before it, usually _acme-challenge.",
  "Eintrag stimmt": "Record correct",
  "Eintrag fehlt": "Record missing",
  "Eintrag falsch": "Record wrong",
  "Ziel gestört": "Destination failing",
  "CNAME-Weg für {domain} entfernen?": "Remove the CNAME path for {domain}?",
  "Zertifikate für {domain} und *.{domain}, die darüber ausgestellt sind, lassen sich danach nicht mehr erneuern. Den Eintrag bei Ihrem Anbieter entfernen Sie selbst.":
    "Certificates for {domain} and *.{domain} issued this way can no longer be renewed. You remove the record at your provider yourself.",
  "Der CNAME-Weg für {domain} ist entfernt.": "The CNAME path for {domain} has been removed.",
  "Zertifikate über einen CNAME-Eintrag": "Certificates through a CNAME record",
  "Sie legen beim Anbieter der Domain einmal einen CNAME an. Er zeigt an eine Stelle, die Strix ändern darf, und dort beweist Strix bei jedem Zertifikat, dass die Domain Ihnen gehört. Einen Zugang zum Anbieter braucht es nicht.":
    "You create a CNAME once at the provider of the domain. It points to a place Strix may change, and that is where Strix proves for every certificate that the domain is yours. No access to the provider is needed.",
  "Für Domains, bei deren Anbieter Strix keinen Zugang hat.":
    "For domains whose provider Strix has no access to.",
  "Die CNAME-Wege konnten nicht geladen werden.": "The CNAME paths could not be loaded.",
  "Noch kein CNAME-Weg eingerichtet.": "No CNAME path set up yet.",
  "Über den acme-dns-Server {server}": "Through the acme-dns server {server}",
  "Über eine angebundene Zone": "Through a connected zone",
  "Eintrag ansehen": "View record",
  "Zugang bei {provider} anlegen": "Create access at {provider}",
  "{provider} ist noch an keinem echten Konto erprobt.":
    "{provider} has not been tried with a real account yet.",
  "Eigener Nameserver": "Your own nameserver",
  "Anbieter suchen": "Search providers",
  "Anbieter wählen": "Choose a provider",
  "CNAME-Weg für Zertifikate eingerichtet": "CNAME path for certificates set up",
  "CNAME-Weg für Zertifikate entfernt": "CNAME path for certificates removed",
  "Dem Zertifikat des acme-dns-Servers {server} vertraut Strix nicht.":
    "Strix does not trust the certificate of the acme-dns server {server}.",
  "Der acme-dns-Server {server} ist nicht erreichbar.": "The acme-dns server {server} cannot be reached.",
  "{server} nimmt keine neue Anmeldung an. Bei einem eigenen Server steht dafür disable_registration auf true: stellen Sie es für die Einrichtung kurz auf false.":
    "{server} does not accept new registrations. On your own server this means disable_registration is true: set it to false for a moment during setup.",
  "Unter {server} antwortet kein acme-dns-Server (HTTP {status}).":
    "No acme-dns server answers at {server} (HTTP {status}).",
  "Der acme-dns-Server {server} kennt die Anmeldung von Strix nicht mehr. Entfernen Sie den CNAME-Weg und richten Sie ihn neu ein.":
    "The acme-dns server {server} no longer knows the registration of Strix. Remove the CNAME path and set it up again.",
  "Der acme-dns-Server {server} hat mit {status} geantwortet.":
    "The acme-dns server {server} responded with {status}.",
  "Diesen Eintrag hat gerade jemand anderes geändert. Bitte noch einmal versuchen.":
    "Someone else has just changed this record. Please try again.",
  "Diesen CNAME-Weg gibt es nicht (mehr).": "This CNAME path does not exist (anymore).",
  "Bitte wählen Sie, wohin der CNAME zeigt: in eine angebundene Zone oder auf einen acme-dns-Server.":
    "Please choose where the CNAME points: to a connected zone or to an acme-dns server.",
  "Die Zone {zone} ist nicht unter DNS angebunden.": "The zone {zone} is not connected under DNS.",
  "{domain} liegt selbst in {zone}. Hinterlegen Sie den Zugang dazu unter Zertifikate, Ausstellung: ein CNAME ist nicht nötig.":
    "{domain} is in {zone} itself. Add its access under Certificates, Issuance: no CNAME is needed.",
  "Für {domain} gibt es schon einen CNAME-Weg. Entfernen Sie ihn zuerst.":
    "There is already a CNAME path for {domain}. Remove it first.",
  "Der Name des Ziels würde zu lang. Bitte wählen Sie eine Zone mit kürzerem Namen.":
    "The name of the destination would be too long. Please choose a zone with a shorter name.",
  "Zertifikate für {domains} werden über diese Zone geprüft. Entfernen Sie zuerst den CNAME-Weg unter Zertifikate, Ausstellung.":
    "Certificates for {domains} are checked through this zone. First remove the CNAME path under Certificates, Issuance.",
  "Bitte geben Sie die Adresse des acme-dns-Servers ein.": "Please enter the address of the acme-dns server.",
  "Das ist keine gültige Adresse. Erwartet wird etwas wie https://auth.example.org.":
    "This is not a valid address. Something like https://auth.example.org is expected.",
  "Die Nameserver ließen sich nicht fragen. Ob der Eintrag für {name} steht, ist unbekannt.":
    "The nameservers could not be asked. Whether the record for {name} exists is unknown.",
  "Der Eintrag steht und zeigt an die richtige Stelle.": "The record exists and points to the right place.",
  "Der Anbieter hat an das Ziel die Domain angehängt: {seen}. Setzen Sie beim Wert einen Punkt ans Ende.":
    "The provider appended the domain to the destination: {seen}. Put a dot at the end of the value.",
  "{name} zeigt auf {seen}. Richtig ist {target}.": "{name} points to {seen}. It should be {target}.",
  "Unter {name} steht ein TXT-Eintrag, daneben geht kein CNAME. Entfernen Sie ihn und legen Sie den CNAME an.":
    "There is a TXT record at {name}, and no CNAME can exist next to it. Remove it and create the CNAME.",
  "Der Eintrag steht unter {doubled}: der Anbieter hängt die Domain selbst an. Tragen Sie als Namen nur {short} ein.":
    "The record is at {doubled}: the provider appends the domain itself. Enter only {short} as the name.",
  "Von diesem Server aus ist unter {name} nichts zu sehen, und Nameserver im Internet ließen sich nicht fragen.":
    "From this server, nothing is visible at {name}, and nameservers on the internet could not be asked.",
  "Unter {name} steht noch kein Eintrag. Nach dem Anlegen dauert es oft ein paar Minuten.":
    "There is no record at {name} yet. After you create it, it often takes a few minutes.",
  "Der Eintrag zeigt auf {target}, aber diese Zone ist nicht mehr unter DNS angebunden. Binden Sie sie wieder an.":
    "The record points to {target}, but this zone is no longer connected under DNS. Connect it again.",
  "Der Zugang zum acme-dns-Server lässt sich nicht entschlüsseln. Entfernen Sie den CNAME-Weg für {domain} und richten Sie ihn neu ein.":
    "The access to the acme-dns server cannot be decrypted. Remove the CNAME path for {domain} and set it up again.",
  "Die gespeicherten Zugangsdaten für {provider} sind unvollständig. Bitte neu hinterlegen.":
    "The stored credentials for {provider} are incomplete. Please add them again.",
  "{provider} hat gerade eine Störung (HTTP {status}). Bitte später noch einmal versuchen.":
    "{provider} is having problems right now (HTTP {status}). Please try again later.",
  "{provider} nimmt gerade keine weiteren Anfragen an. Bitte in einer Minute noch einmal versuchen.":
    "{provider} is not accepting more requests right now. Please try again in a minute.",
  "{provider} hat die Zugangsdaten abgelehnt. Bitte prüfen Sie, ob sie vollständig kopiert sind und noch gelten.":
    "{provider} rejected the credentials. Please check that they were copied completely and are still valid.",
  "{provider}: Der Zugang darf das nicht. Bitte prüfen Sie, ob er die Zone lesen und ändern darf.":
    "{provider}: This access is not allowed to do that. Please check that it may read and change the zone.",
  "{provider} kennt diese Zone oder diesen Eintrag nicht (mehr).":
    "{provider} does not know this zone or record (anymore).",
  "{provider}: {message}": "{provider}: {message}",
  "{provider} hat mit {status} geantwortet.": "{provider} responded with {status}.",
  "{provider} liefert mehr Zonen oder Einträge, als Strix liest.":
    "{provider} returns more zones or records than Strix reads.",
  "Dieses INWX-Konto verlangt einen zweiten Faktor. Tragen Sie das Geheimnis der Authenticator-App ein, oder nehmen Sie ein Unterkonto ohne zweiten Faktor.":
    "This INWX account requires a second factor. Enter the secret of the authenticator app, or use a sub-account without a second factor.",
  "INWX hat den Code des zweiten Faktors abgelehnt. Bitte prüfen Sie das Geheimnis und die Uhrzeit dieses Servers.":
    "INWX rejected the code of the second factor. Please check the secret and the clock of this server.",
  "Dieser API-Key gehört zur neuen API von netcup, sie kann nur Zertifikate. Legen Sie im CCP unter Stammdaten, API einen Legacy API Key an.":
    "This API key belongs to the new netcup API, which only handles certificates. Create a Legacy API Key in the CCP under Master data, API.",
  "netcup hat den Eintrag angenommen, zeigt ihn aber nicht. Bitte im CCP nachsehen.":
    "netcup accepted the record but does not show it. Please check in the CCP.",
  "Dem OVH-Schlüssel fehlt ein Recht: {method} auf {path}. Legen Sie ihn mit diesem Recht neu an.":
    "The OVH key lacks a right: {method} on {path}. Create it again with this right.",
  "Amazon Route 53 lehnt die Anfrage ab, weil die Uhr dieses Servers falsch geht. Bitte die Uhrzeit stellen.":
    "Amazon Route 53 rejects the request because the clock of this server is wrong. Please set the time.",
  "Den {type}-Eintrag unter {name} ändert Strix nicht: er ist beim Anbieter mehr als ein einfacher Wert.":
    "Strix does not change the {type} record at {name}: at the provider it is more than a plain value.",
  "Für {domains} fehlt der CNAME-Weg. Eingerichtet ist er für {delegated}, jeweils mit der Wildcard darunter. Ergänzen Sie ihn unter Zertifikate, Ausstellung.":
    "There is no CNAME path for {domains}. It is set up for {delegated}, each with the wildcard below it. Add it under Certificates, Issuance.",
  "Präfix": "Prefix",
  "IONOS zeigt Präfix und Secret beim Anlegen des API-Keys, das Secret nur einmal.":
    "IONOS shows prefix and secret when you create the API key, the secret only once.",
  "Secret": "Secret",
  "Der API-Key gilt für alle Domains des Vertrags.": "The API key covers all domains of the contract.",
  "Kundennummer": "Customer number",
  "Legacy API Key": "Legacy API Key",
  "Im CCP unter Stammdaten, API. Ein Key der neuen API reicht nicht, er kann nur Zertifikate.":
    "In the CCP under Master data, API. A key of the new API is not enough, it only handles certificates.",
  "Legacy API Password": "Legacy API Password",
  "Der Zugang gilt für alle Domains mit den Nameservern von netcup.":
    "The access covers all domains that use the netcup nameservers.",
  "Am besten ein Unterkonto, das nur DNS verwalten darf. API-Tokens gibt es bei INWX nicht.":
    "Preferably a sub-account that may only manage DNS. INWX has no API tokens.",
  "Geheimnis der Authenticator-App": "Authenticator app secret",
  "Nur mit zweitem Faktor: der Text, den INWX beim Einrichten neben dem QR-Code zeigt.":
    "Only with a second factor: the text INWX shows next to the QR code during setup.",
  "Das ist nicht das Geheimnis der Authenticator-App. Es besteht aus den Buchstaben A bis Z und den Ziffern 2 bis 7, ohne Leerzeichen. Tragen Sie den Text ein, den INWX beim Einrichten neben dem QR-Code zeigt, nicht den sechsstelligen Code.":
    "This is not the secret of the authenticator app. It consists of the letters A to Z and the digits 2 to 7, without spaces. Enter the text INWX shows next to the QR code during setup, not the six-digit code.",
  "Unter Token Management. Er braucht Schreibrecht auf die Domain, sonst keine Rechte.":
    "Under Token Management. It needs write access to the domain and no other rights.",
  "Region des Kontos": "Account region",
  "Application Key": "Application Key",
  "Der Link unten öffnet die Seite von OVH mit den nötigen Rechten. Als Gültigkeit „Unlimited“ wählen.":
    "The link below opens the OVH page with the required rights. Choose “Unlimited” as the validity.",
  "Application Secret": "Application Secret",
  "Consumer Key": "Consumer Key",
  "Access Key ID": "Access Key ID",
  "Von einem IAM-Benutzer mit den Rechten route53:ListHostedZones, GetHostedZone, ListResourceRecordSets, ChangeResourceRecordSets und GetChange.":
    "From an IAM user with the permissions route53:ListHostedZones, GetHostedZone, ListResourceRecordSets, ChangeResourceRecordSets, and GetChange.",
  "Secret Access Key": "Secret Access Key",
  "Abonnement-ID": "Subscription ID",
  "Verzeichnis-ID (Mandant)": "Directory (tenant) ID",
  "Anwendungs-ID (Client)": "Application (client) ID",
  "Eine App-Registrierung mit der Rolle „DNS Zone Contributor“ auf der Zone oder ihrer Ressourcengruppe.":
    "An app registration with the role “DNS Zone Contributor” on the zone or its resource group.",
  "Geheimer Clientschlüssel": "Client secret",
  "Der Wert, nicht die ID des Schlüssels. Er läuft ab: danach gelingt keine Erneuerung mehr.":
    "The value, not the ID of the secret. It expires, and renewals fail after that.",
  "Ein Personal Access Token mit den Rechten domain: read, create, update und delete.":
    "A personal access token with the scopes domain: read, create, update, and delete.",
  "CNAME-Eintrag": "CNAME record",
  "Der CNAME-Eintrag gilt für {delegated} und eine Ebene darunter. {domain} liegt dort nicht.":
    "The CNAME record covers {delegated} and one level below. {domain} is not in there.",
  "CNAME-Wege übernommen": "CNAME paths applied",
  "CNAME-Wege übernehmen": "Apply CNAME paths",
};
