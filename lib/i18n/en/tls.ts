/** Client-Zertifikate, TLS durchreichen und das PROXY-Protokoll. */
export const tls: Record<string, string> = {
  'PROXY-Protokoll': 'PROXY protocol',
  'PROXY-Protokoll zum Ziel': 'PROXY protocol to the target',
  'Websites brauchen es selten: die Adresse des Besuchers steht schon in X-Forwarded-For. Manche Programme lesen sie nur aus dem PROXY-Protokoll. Eine Pfad-Regel hat ihre eigene Einstellung.':
    'Websites rarely need it: the visitor’s address is already in X-Forwarded-For. Some programs only read it from the PROXY protocol. A path rule has its own setting.',
  'Wie das Ziel die Adresse des Besuchers erfährt.': 'How the target learns the visitor’s address.',
  'Das Ziel sieht sonst als Absender nur diesen Server. Mit dem PROXY-Protokoll nennt HAProxy ihm am Anfang jeder Verbindung die echte Adresse.':
    'Otherwise the target only sees this server as the sender. With the PROXY protocol HAProxy tells it the real address at the start of every connection.',
  'Version 1': 'Version 1',
  'Version 2': 'Version 2',
  'Üblich, etwa bei nginx, Traefik und Postfix': 'Usual, for example with nginx, Traefik and Postfix',
  'Als Text, für ältere Programme': 'As text, for older programs',
  'Das Ziel muss das PROXY-Protokoll erwarten. Sonst beantwortet es keine Anfrage mehr.':
    'The target must expect the PROXY protocol. Otherwise it no longer answers any request.',
  'Unbekannte Fassung des PROXY-Protokolls. Erlaubt sind v1 und v2.': 'Unknown version of the PROXY protocol. Allowed are v1 and v2.',
  'server-Zeilen mit unterschiedlichem PROXY-Protokoll': 'server lines with different PROXY protocol',
  'Load Balancer davor': 'Load balancer in front',
  'Reicht ein Load Balancer die Verbindungen nur weiter, sieht Strix von jedem Besucher dessen Adresse. Mit dem PROXY-Protokoll nennt er die echte: für Statistik, Sperren und Länder. Von allen anderen Adressen gilt es nicht, sie kommen weiter normal durch. Es gilt für Port 80 und 443, nicht für HTTP/3 und nicht für Ports von TCP-Weiterleitungen.':
    'If a load balancer only passes connections on, Strix sees its address for every visitor. With the PROXY protocol it names the real one: for statistics, locks and countries. It is not accepted from any other address, those keep getting through normally. It applies to ports 80 and 443, not to HTTP/3 and not to the ports of TCP forwards.',
  'Von diesen Adressen erwartet HAProxy das PROXY-Protokoll.': 'From these addresses HAProxy expects the PROXY protocol.',
  'Das PROXY-Protokoll wurde von Hand eingerichtet. Es wirkt weiter, lässt sich hier aber nicht ändern.':
    'The PROXY protocol was set up by hand. It stays in effect but cannot be changed here.',
  'Leer heißt: es steht keiner davor. Jeder Besucher kommt direkt an.': 'Empty means: there is none in front. Every visitor arrives directly.',
  'Der Load Balancer muss es auf Port 80 und 443 schicken, Version 1 oder 2. Kommt von dort eine Verbindung ohne, weist HAProxy sie ab.':
    'The load balancer has to send it on ports 80 and 443, version 1 or 2. HAProxy rejects a connection from there without it.',
  'Verbindung könnte abreißen': 'Connection could be lost',
  'Trotzdem übernehmen': 'Apply anyway',
  'Schickt der Load Balancer das PROXY-Protokoll weiter, kommt über ihn danach keine Verbindung mehr zustande, auch nicht zu dieser Oberfläche. Schalten Sie es dort gleich danach aus.':
    'If the load balancer keeps sending the PROXY protocol, no connection through it works afterwards, not even to this interface. Turn it off there right after.',
  'Sie kommen gerade von {ip}, und von dort erwartet HAProxy danach das PROXY-Protokoll. Schickt der Load Balancer es noch nicht, ist diese Oberfläche für Sie nicht mehr erreichbar. Halten Sie einen Weg am Load Balancer vorbei bereit, oder stellen Sie ihn gleich danach um.':
    'You are currently coming from {ip}, and HAProxy will expect the PROXY protocol from there. If the load balancer does not send it yet, you can no longer reach this interface. Keep a way around the load balancer ready, or switch it over right after.',
  'Das Netz {address} ist zu groß. Jeder darin könnte sich mit dem PROXY-Protokoll eine beliebige Adresse geben. Tragen Sie die Adressen des Load Balancers ein.':
    'The network {address} is too large. Anyone in it could give themselves any address with the PROXY protocol. Enter the addresses of the load balancer.',
  'Das PROXY-Protokoll wurde in der Konfiguration von Hand eingerichtet. Entfernen Sie diese Zeilen („expect-proxy“) zuerst.':
    'The PROXY protocol was set up by hand in the configuration. Remove these lines (“expect-proxy”) first.',
  'In der Konfiguration fehlt eine Zeile „bind“ für Port 443 mit eigenen Zertifikaten. Client-Zertifikate und TLS durchreichen brauchen sie.':
    'The configuration has no “bind” line for port 443 with its own certificates. Client certificates and TLS passthrough need it.',
  'Die Zeilen „bind“ für Port 443 unterscheiden sich in ihren Angaben zu TLS. TLS durchreichen geht nur, wenn sie gleich sind.':
    'The “bind” lines for port 443 differ in their TLS settings. TLS passthrough only works if they are the same.',
  'TLS durchreichen': 'TLS passthrough',
  'Durchgereichte Domain bearbeiten': 'Edit passthrough domain',
  'Durchgereichte Domain entfernen?': 'Remove passthrough domain?',
  '{domains} ist danach nicht mehr erreichbar, und was gerade darüber läuft, bricht ab. Ein DNS-Eintrag dazu bleibt stehen.':
    '{domains} can no longer be reached afterwards, and whatever is running over it is cut off. A DNS record for it stays.',
  'Eine Domain, deren Zertifikat beim Ziel liegt.': 'A domain whose certificate is on the target.',
  'Eine Domain, deren Zertifikat beim Ziel liegt. Selten nötig.': 'A domain whose certificate is on the target. Rarely needed.',
  'Wie HAProxy das Ziel erreicht, mit dem Port, auf dem es HTTPS spricht.':
    'How HAProxy reaches the target, with the port on which it speaks HTTPS.',
  'HAProxy liest nur, zu welcher Domain ein Besucher will, und reicht die verschlüsselte Verbindung unverändert weiter. Zertifikat, Anmeldung und Kopfzeilen sind Sache des Ziels. Statistik und Log zeigen Verbindungen, keine einzelnen Seiten.':
    'HAProxy only reads which domain a visitor wants and passes the encrypted connection on unchanged. Certificate, sign-in and headers are up to the target. Statistics and log show connections, not individual pages.',
  'Was auf Port 443 für sie ankommt, geht ans Ziel.': 'Whatever arrives for them on port 443 goes to the target.',
  'DNS-Einträge anlegen': 'Create DNS records',
  'Für Domains in Ihren Zonen, wo noch keiner steht.': 'For domains in your zones that have none yet.',
  'Freiwillig. Ohne Namen steht die Domain in der Liste.': 'Optional. Without a name the list shows the domain.',
  'Das Ziel braucht ein eigenes gültiges Zertifikat. Eine Anmeldung, Schutzregeln oder Kopfzeilen von Strix gibt es hier nicht, HAProxy sieht nicht in die Verbindung hinein.':
    'The target needs a valid certificate of its own. There is no sign-in, no protection rules and no headers from Strix here, HAProxy cannot see into the connection.',
  'Die Domain {domain} reicht schon „{id}“ durch.': 'The domain {domain} is already passed through by “{id}”.',
  'TLS lässt sich nur auf Port 443 durchreichen.': 'TLS can only be passed through on port 443.',
  'Die Kennung beginnt hier mit {prefix}.': 'The ID starts with {prefix} here.',
  'Aus einer Weiterleitung mit eigenem Port wird keine durchgereichte Domain und umgekehrt. Legen Sie sie neu an.':
    'A forward with its own port cannot become a passthrough domain or the other way around. Create a new one.',
  'Client-Zertifikate': 'Client certificates',
  'Client-Zertifikat': 'Client certificate',
  'Besucher weisen sich mit einem Zertifikat aus, das in ihrem Browser oder Gerät liegt (mTLS). Ausgestellt hat es Ihre eigene Zertifizierungsstelle. Das gilt für alle Domains dieses Ziels und zusätzlich zu einer Sperre unter „Zugriff“. Andere Ziele fragen weiter nicht danach.':
    'Visitors identify themselves with a certificate stored in their browser or device (mTLS), issued by your own certificate authority. This applies to all domains of this target and in addition to a lock under “Access”. Other targets still do not ask for one.',
  'Besucher brauchen kein eigenes Zertifikat.': 'Visitors need no certificate of their own.',
  'Ohne gültiges Zertifikat kommt keine Verbindung zustande.': 'Without a valid certificate no connection is made.',
  'HAProxy fragt nach einem Zertifikat und lässt auch ohne durch.': 'HAProxy asks for a certificate and lets visitors through without one.',
  'Dafür braucht es eine eigene Zertifizierungsstelle.': 'This needs a certificate authority of your own.',
  'Pflicht': 'Required',
  'Freiwillig': 'Optional',
  'Über dieses Ziel läuft Strix selbst, deshalb nur freiwillig.': 'Strix itself runs through this target, so only optional.',
  'Wer noch kein Zertifikat hat, sieht nur eine Fehlermeldung seines Browsers. Auch Apps und Überwachungen brauchen eines.':
    'Anyone without a certificate only sees an error from their browser. Apps and monitoring need one too.',
  'Ein Browser mit mehreren Zertifikaten fragt jeden Besucher, welches er nehmen soll.':
    'A browser with several certificates asks every visitor which one to use.',
  'Kopfzeile mit dem Namen': 'Header with the name',
  'Das Ziel bekommt den Namen (CN) aus dem Zertifikat des Besuchers. Schickt ein Besucher selbst so eine Kopfzeile, entfernt Strix sie. Leer heißt: das Ziel bekommt ihn nicht.':
    'The target receives the name (CN) from the visitor’s certificate. If a visitor sends such a header themselves, Strix removes it. Empty means: the target does not receive it.',
  'Das Ziel darf nur über Strix erreichbar sein. Wer es direkt aufruft, kann sich dort jeden Namen geben.':
    'The target must only be reachable through Strix. Anyone who calls it directly can use any name there.',
  'Hinein kommt nur, wer ein Zertifikat von {ca} hat.': 'Only visitors with a certificate from {ca} get in.',
  'HAProxy fragt nach einem Zertifikat von {ca} und lässt auch ohne durch.':
    'HAProxy asks for a certificate from {ca} and lets visitors through without one.',
  'Wählen Sie die Zertifizierungsstelle, deren Client-Zertifikate gelten.': 'Choose the certificate authority whose client certificates are valid.',
  'In der Kopfzeile „{name}“ lässt sich der Name aus dem Zertifikat nicht weitergeben. Nehmen Sie einen Namen wie X-SSL-Client-CN.':
    'The header “{name}” cannot carry the name from the certificate. Use a name like X-SSL-Client-CN.',
  'Die Kopfzeile {name} ist an diesem Ziel schon vergeben.': 'The header {name} is already in use on this target.',
  'Eine Weiterleitung hat keine Client-Zertifikate und kein PROXY-Protokoll.': 'A redirect has no client certificates and no PROXY protocol.',
  'Über dieses Ziel ist die Oberfläche von Strix erreichbar ({url}). Ein Client-Zertifikat geht hier nur freiwillig.':
    'The Strix interface is reached through this target ({url}). A client certificate can only be optional here.',
  'Eine eigene Zertifizierungsstelle bestätigt die Zertifikate von Zielen oder die von Besuchern. Für Ziele: am Ziel unter „HTTPS, Zertifikat prüfen“ auswählen. HAProxy nimmt dessen Zertifikat dann nur an, wenn diese Stelle es ausgestellt hat und es für die aufgerufene Domain gilt oder für den Namen unter „Name im Zertifikat“. Für Besucher: am Ziel unter „Erweitert“, „Client-Zertifikate“.':
    'Your own certificate authority confirms the certificates of targets or those of visitors. For targets: choose it on the target under “HTTPS, verify certificate”. HAProxy then only accepts its certificate if this authority issued it and it is valid for the requested domain or for the name under “Name in the certificate”. For visitors: on the target under “Advanced”, “Client certificates”.',
  'Gebraucht wird sie für Ziele mit einem Zertifikat aus einer eigenen CA und für Client-Zertifikate.':
    'It is needed for targets with a certificate from your own CA and for client certificates.',
  '(Besucher)': '(visitors)',
  'Sperrliste': 'Revocation list',
  'Sperrliste (PEM)': 'Revocation list (PEM)',
  'Neue Sperrliste (PEM)': 'New revocation list (PEM)',
  'Sperrliste nicht lesbar': 'Revocation list not readable',
  '1 Zertifikat gesperrt': '1 certificate revoked',
  '{count} Zertifikate gesperrt': '{count} certificates revoked',
  'Sperrliste ohne Ablauf, {count}': 'Revocation list without expiry, {count}',
  'Sperrliste abgelaufen am {date}': 'Revocation list expired on {date}',
  'Sperrliste läuft am {date} ab': 'Revocation list expires on {date}',
  'Sperrliste bis {date}, {count}': 'Revocation list until {date}, {count}',
  'Leer lassen, wenn nur die Sperrliste neu ist.': 'Leave empty if only the revocation list is new.',
  'Welche Client-Zertifikate dieser Stelle nicht mehr gelten, obwohl sie noch nicht abgelaufen sind. Nur für Ziele, die Zertifikate von Besuchern verlangen. Eine Sperrliste gilt oft nur Tage: danach lehnt HAProxy jedes Zertifikat ab, bis die neue da ist. Strix erinnert vorher. Zwischenstellen brauchen ihre eigene, alle Listen kommen hintereinander in das Feld.':
    'Which client certificates of this authority are no longer valid although they have not expired yet. Only for targets that ask visitors for certificates. A revocation list is often valid for days only: after that HAProxy rejects every certificate until the new one is there. Strix reminds you before. Intermediate authorities need their own, all lists go into the field one after another.',
  'Muss vor ihrem Ablauf ersetzt werden.': 'Has to be replaced before it expires.',
  'Freiwillig, für zurückgezogene Client-Zertifikate.': 'Optional, for revoked client certificates.',
  'Als Text einfügen oder die Datei der Zertifizierungsstelle laden, .crl oder .pem.':
    'Paste as text or load the file of the certificate authority, .crl or .pem.',
  'Die Sperrliste ist größer als 1 MB.': 'The revocation list is larger than 1 MB.',
  'Die Sperrliste ist größer als 1,5 MB.': 'The revocation list is larger than 1.5 MB.',
  'Sperrliste entfernen': 'Remove revocation list',
  'Zurückgezogene Zertifikate gelten danach wieder, bis sie ablaufen.': 'Revoked certificates are valid again afterwards until they expire.',
  'Die Sperrliste lässt sich nicht lesen. Ist der Text vollständig kopiert?': 'The revocation list cannot be read. Was the text copied completely?',
  'Hier steht keine Sperrliste. Erwartet wird ein Text, der mit -----BEGIN X509 CRL----- beginnt.':
    'This is not a revocation list. Expected is a text starting with -----BEGIN X509 CRL-----.',
  'Die Sperrliste stammt nicht von dieser Zertifizierungsstelle.': 'The revocation list does not come from this certificate authority.',
  'Für {names} fehlt die Sperrliste. HAProxy lehnte sonst jedes Client-Zertifikat ab. Fügen Sie die Listen aller Stellen hintereinander ein.':
    'The revocation list for {names} is missing. HAProxy would otherwise reject every client certificate. Paste the lists of all authorities one after another.',
  'Die Sperrliste galt nur bis zum {date}. HAProxy lehnte damit jedes Client-Zertifikat ab.':
    'The revocation list was only valid until {date}. HAProxy would reject every client certificate with it.',
  'Die Sperrliste ließ sich nicht einsetzen: {detail}': 'The revocation list could not be put in place: {detail}',
  'Die hinterlegte Sperrliste gehört nicht zur neuen Zertifizierungsstelle. Fügen Sie die passende mit ein, oder entfernen Sie die alte zuerst.':
    'The stored revocation list does not belong to the new certificate authority. Paste the matching one as well, or remove the old one first.',
  'Nach dem Ablauf lehnt HAProxy jedes Client-Zertifikat dieser Stelle ab.':
    'After it expires HAProxy rejects every client certificate of this authority.',
  'Sperrliste von {name}': 'Revocation list of {name}',
  'Sperrliste von {name} ist abgelaufen': 'Revocation list of {name} has expired',
  'Sperrliste von {name} läuft am {date} ab': 'Revocation list of {name} expires on {date}',
  'Was zu tun ist: holen Sie die neue Sperrliste der Zertifizierungsstelle und ersetzen Sie die alte unter Zertifikate, Reiter Zertifizierungsstellen. Nach ihrem Ablauf lehnt HAProxy jedes Client-Zertifikat dieser Stelle ab, auch gültige.':
    'What to do: get the new revocation list of the certificate authority and replace the old one under Certificates, tab Certificate authorities. After it expires HAProxy rejects every client certificate of this authority, even valid ones.',
  'Auf {node} prüft HAProxy die Zertifikate von Besuchern gegen eine Sperrliste, die bald oder schon nicht mehr gilt.':
    'On {node} HAProxy checks the certificates of visitors against a revocation list that expires soon or already has.',
  'Eine Zertifizierungsstelle oder Sperrliste für Client-Zertifikate ist abgelaufen. An diesen Zielen kommt niemand mehr hinein: {list}.':
    'A certificate authority or revocation list for client certificates has expired. Nobody gets into these targets anymore: {list}.',
  'Eine Zertifizierungsstelle oder Sperrliste für Client-Zertifikate läuft bald ab.':
    'A certificate authority or revocation list for client certificates expires soon.',

  'Unter {host} ist die Oberfläche von Strix erreichbar ({url}). Diese Domain lässt sich nicht durchreichen.':
    'The Strix interface is reached at {host} ({url}). This domain cannot be passed through.',
  'Über dieses Ziel ist die Oberfläche von Strix erreichbar ({url}). Sie versteht das PROXY-Protokoll nicht.':
    'The Strix interface is reached through this target ({url}). It does not understand the PROXY protocol.',
  'Eine Zeile vor dem Ziel antwortet selbst. Das Client-Zertifikat prüft HAProxy erst danach: diese Antwort bekommt auch, wer keines hat.':
    'A line in front of the target answers by itself. HAProxy checks the client certificate only afterwards: visitors without one get this answer too.',

  'Client-Zertifikate von mehreren Zertifizierungsstellen ({list}) gehen mit HAProxy {version} nicht: wer ein Zertifikat der einen hat, käme damit auch an Ziele, die eine andere verlangen. Aktualisieren Sie HAProxy, mindestens auf 3.4.4, 3.2.23, 3.0.27 oder 2.8.28, oder nehmen Sie für alle Ziele dieselbe Stelle.':
    'Client certificates from several certificate authorities ({list}) do not work with HAProxy {version}: whoever has a certificate from one of them would also reach targets that require another. Update HAProxy to at least 3.4.4, 3.2.23, 3.0.27 or 2.8.28, or use the same authority for all targets.',
  '{address} meint auch IPv4-Adressen in der Schreibweise von IPv6. Tragen Sie IPv4-Adressen als solche ein, zum Beispiel 10.0.0.0/8.':
    '{address} also covers IPv4 addresses written as IPv6. Enter IPv4 addresses as such, for example 10.0.0.0/8.',
  'Für TLS durchreichen schreibt Strix Zeilen in haproxy.cfg, und dort hat jemand etwas geändert. Es fehlt „{expected}“. Nehmen Sie die Änderung zurück, vorher schreibt Strix nichts.':
    'Strix writes lines into haproxy.cfg for TLS passthrough, and someone changed something there. “{expected}” is missing. Undo the change, Strix writes nothing before that.',
  'Für TLS durchreichen schreibt Strix Zeilen in haproxy.cfg, und dort hat jemand etwas geändert. Vor „{found}“ gehört eine Leerzeile. Nehmen Sie die Änderung zurück, vorher schreibt Strix nichts.':
    'Strix writes lines into haproxy.cfg for TLS passthrough, and someone changed something there. An empty line belongs before “{found}”. Undo the change, Strix writes nothing before that.',
  'Für TLS durchreichen schreibt Strix Zeilen in haproxy.cfg, und dort hat jemand etwas geändert. Statt „{found}“ gehört dorthin „{expected}“. Nehmen Sie die Änderung zurück, vorher schreibt Strix nichts.':
    'Strix writes lines into haproxy.cfg for TLS passthrough, and someone changed something there. Instead of “{found}” it should say “{expected}”. Undo the change, Strix writes nothing before that.',
  'Die Domains von „{id}“ (acl sni_{id}) hat jemand in haproxy.cfg so geändert, dass Strix sie nicht mehr liest. Das Ziel bekäme keine Verbindungen mehr. Nehmen Sie die Änderung zurück, vorher schreibt Strix nichts.':
    'Someone changed the domains of “{id}” (acl sni_{id}) in haproxy.cfg so that Strix no longer reads them. The target would get no more connections. Undo the change, Strix writes nothing before that.',
  'Mit „chroot {value}“ geht TLS durchreichen nicht: HAProxy braucht dort einen festen Ordner. Tragen Sie in haproxy.cfg unter „global“ einen ein, zum Beispiel „chroot /var/lib/haproxy“.':
    'TLS passthrough does not work with “chroot {value}”: HAProxy needs a fixed folder there. Enter one in haproxy.cfg under “global”, for example “chroot /var/lib/haproxy”.',
  'Trotzdem zurückholen': 'Restore anyway',
  'Die Fassung wird geprüft…': 'Checking the version…',

  // Import und Übernahme
  'Der Port nimmt seine Zertifikate aus der Liste {file} (crt-list). Darin kann stehen, dass Besucher ein Client-Zertifikat brauchen, und Strix liest sie nicht. Importiert wäre die Domain vielleicht für jeden erreichbar. Nennen Sie die Zertifikate in der Zeile „bind“ mit crt, oder legen Sie das Ziel von Hand an.':
    'The port takes its certificates from the list {file} (crt-list). It can say that visitors need a client certificate, and Strix does not read it. Once imported, anyone might reach the domain. Name the certificates in the “bind” line with crt, or create the target by hand.',
  'Die Ports dieses Frontends verlangen Client-Zertifikate auf verschiedene Weise. Strix kennt eine je Ziel.':
    'The ports of this frontend ask for client certificates in different ways. Strix knows one per target.',
  'Die Frage nach einem Client-Zertifikat entfällt: die Ports dieses Frontends stellen sie verschieden.':
    'The request for a client certificate is dropped: the ports of this frontend ask in different ways.',
  'Der Port verlangt ein Client-Zertifikat, und die Zertifizierungsstelle {file} ist in Strix nicht hinterlegt. Importiert wäre die Domain für jeden erreichbar. Hinterlegen Sie die Stelle unter Zertifikate und legen Sie das Ziel damit an.':
    'The port requires a client certificate, and the certificate authority {file} is not stored in Strix. Once imported, anyone could reach the domain. Store the authority under Certificates and create the target with it.',
  'Die Frage nach einem Client-Zertifikat entfällt: die Zertifizierungsstelle {file} ist in Strix nicht hinterlegt.':
    'The request for a client certificate is dropped: the certificate authority {file} is not stored in Strix.',
  'Die Sperrliste {file} ist in Strix nicht hinterlegt. Importiert gälten zurückgezogene Client-Zertifikate wieder.':
    'The revocation list {file} is not stored in Strix. Once imported, revoked client certificates would be valid again.',
  'Die Frage nach einem Client-Zertifikat entfällt: die Sperrliste {file} ist in Strix nicht hinterlegt.':
    'The request for a client certificate is dropped: the revocation list {file} is not stored in Strix.',
  'Das Frontend davor beschränkt, wer Port 443 erreicht. Strix übernimmt das nicht, importiert wäre die Domain für jeden erreichbar.':
    'The frontend in front limits who reaches port 443. Strix does not take that over, once imported anyone could reach the domain.',
  'Das PROXY-Protokoll nimmt Strix nur von eingetragenen Adressen an. Tragen Sie den Load Balancer unter Einstellungen, HAProxy ein.':
    'Strix accepts the PROXY protocol only from listed addresses. Enter the load balancer under Settings, HAProxy.',
  '{domain} verlangt in {sources} ein anderes Client-Zertifikat als in {section}. Strix kennt eine Regel je Ziel.':
    '{domain} requires a different client certificate in {sources} than in {section}. Strix knows one rule per target.',
  'Nur ein Teil der Ziele bekommt das PROXY-Protokoll, oder in verschiedenen Fassungen. Strix kennt eine je Backend.':
    'Only some of the targets get the PROXY protocol, or in different versions. Strix knows one per backend.',
  'Eine Weiterleitung, die ein Client-Zertifikat verlangt, kennt Strix nicht.': 'Strix does not know a redirect that requires a client certificate.',
  'Client-Zertifikat von {name}, Pflicht': 'Client certificate of {name}, required',
  'Client-Zertifikat von {name}, freiwillig': 'Client certificate of {name}, optional',
  'Nach dem Namen (SNI) verteilt Strix nur Port 443.': 'Strix distributes only port 443 by name (SNI).',
  'Das führt zu einem Frontend dieser Datei. Port 443 verteilt Strix selbst.': 'This leads to a frontend of this file. Strix distributes port 443 itself.',
  'In mode tcp kennt Strix nur Weichen nach dem Namen (SNI), ohne weitere Bedingung.':
    'In mode tcp Strix only knows switches by name (SNI), without further conditions.',
  'Die Domain {domain} wird in dieser Datei durchgereicht. Beides zugleich geht nicht.': 'The domain {domain} is passed through in this file. Both at once is not possible.',
  'Dieser Port verlangt von jeder Verbindung das PROXY-Protokoll. Wer nicht über den Load Balancer kommt, erreicht ihn nicht.':
    'This port requires the PROXY protocol from every connection. Whoever does not come through the load balancer cannot reach it.',
};
