/** Captive Portal: die Seite in Strix, die öffentliche Seite und die Meldungen dazu. */
export const portal: Record<string, string> = {
  // Die Seite in Strix
  'Captive Portal': 'Captive portal',
  'Anmelden, dann ist der eigene Anschluss für eine Zeit freigeschaltet.': 'Sign in, and your own connection is let through for a while.',
  'Den Begriff kennt man vom WLAN im Hotel: erst anmelden, dann geht es weiter. Hier meldet man sich auf einer öffentlichen Seite an, und danach kommt der eigene Internetanschluss für eine begrenzte Zeit an Ziele, die sonst gesperrt sind.':
    'You know the term from hotel Wi-Fi: sign in first, then carry on. Here you sign in on a public page, and afterwards your own internet connection reaches targets that are otherwise locked, for a limited time.',
  'Das Captive Portal konnte nicht geladen werden.': 'The captive portal could not be loaded.',
  'Unterwegs an Ihre Dienste': 'Reach your services on the road',
  'Das Portal wird eingerichtet': 'The portal is being set up',
  'Jemand meldet sich auf einer eigenen Seite mit dem Strix-Konto an.': 'Someone signs in on a dedicated page with their Strix account.',
  'Die Internetadresse des Anschlusses ist danach eine Stunde freigeschaltet.': 'The internet address of that connection is then let through for an hour.',
  'Von dort aus gehen SSH, Datenbanken und Apps, für alle anderen bleiben sie zu.': 'SSH, databases and apps work from there, and stay closed for everyone else.',
  'Ohne Portal kommt über angemeldete Adressen niemand durch: {names}.': 'Without a portal nobody gets through via signed-in addresses: {names}.',
  'Portalseite': 'Portal page',
  'An': 'On',
  'Anmelden schaltet den Anschluss frei.': 'Signing in lets the connection through.',
  'Niemand kommt darüber durch.': 'Nobody gets through this way.',
  'Erfasst': 'Captured',
  'IPv4 und IPv6': 'IPv4 and IPv6',
  'Jede Adresse': 'Every address',
  'Nur eine von beiden': 'Only one of the two',
  'Wer IPv4 und IPv6 hat, kommt mit dem Browser vielleicht über das eine und mit SSH über das andere. Über zwei weitere Namen, einen je Art, sieht die Portalseite beide Adressen.':
    'With both IPv4 and IPv6, a browser may use one and SSH the other. Through two more names, one of each kind, the portal page sees both addresses.',
  'Wer IPv4 und IPv6 hat, wird nur mit einer Adresse freigeschaltet. Strix kann das selbst einrichten.':
    'People with both IPv4 and IPv6 are let through with one address only. Strix can set this up itself.',
  'Wer IPv4 und IPv6 hat, wird nur mit einer Adresse freigeschaltet. Dafür fehlen diese DNS-Einträge:':
    'People with both IPv4 and IPv6 are let through with one address only. These DNS records are missing:',
  'Einrichten fehlgeschlagen': 'Setup failed',
  'Die beiden Namen ließen sich nicht einrichten.': 'The two names could not be set up.',
  'Das Ziel der Seite wurde von Hand geändert. Hier lässt es sich nur noch ansehen.': 'The target of the page was changed by hand. It can only be viewed here.',
  'Danach kommt hier niemand mehr durch: {names}. Alle Freischaltungen enden, laufende TCP-Verbindungen darüber werden getrennt.':
    'Nobody will get through here afterwards: {names}. All grants end and open TCP connections that use them are cut.',
  'Alle Freischaltungen enden, laufende TCP-Verbindungen darüber werden getrennt.': 'All grants end and open TCP connections that use them are cut.',
  'Captive Portal ausschalten?': 'Switch off the captive portal?',
  'Ausschalten fehlgeschlagen': 'Switching off failed',
  'Captive Portal einschalten?': 'Switch on the captive portal?',
  'Die Seite unter {domain} ist danach wieder für alle erreichbar.': 'The page at {domain} is then reachable for everyone again.',
  'Einschalten': 'Switch on',
  'Einschalten fehlgeschlagen': 'Switching on failed',
  'Captive Portal entfernen?': 'Remove the captive portal?',
  'Zertifikat und DNS-Einträge der Seite gehen mit.': 'The certificate and DNS records of the page are removed too.',
  // Der Dialog
  'Captive Portal einrichten': 'Set up the captive portal',
  'Captive Portal bearbeiten': 'Edit the captive portal',
  'Unter dieser Adresse melden sich Ihre Leute an. Sie muss von überall erreichbar sein und direkt auf diesen Server zeigen, ohne einen Proxy wie Cloudflare davor.':
    'Your people sign in at this address. It must be reachable from everywhere and point straight at this server, without a proxy such as Cloudflare in front.',
  'Dauer der Freischaltung': 'How long a grant lasts',
  'Solange die Seite offen ist, verlängert sie sich von selbst.': 'It is extended automatically while the page is open.',
  'Läuft sie ab, bleiben offene Verbindungen bestehen. Neue gehen erst nach einer neuen Anmeldung.':
    'When it runs out, open connections stay up. New ones need another sign-in.',
  'Unter {domain} läuft schon ein Ziel. Das Portal braucht eine eigene Domain.': 'A target already runs at {domain}. The portal needs a domain of its own.',
  'Gespeichert': 'Saved',
  'Das Captive Portal ließ sich nicht speichern.': 'The captive portal could not be saved.',
  // Freischaltungen
  'Freigeschaltet': 'Let through',
  'Gerade ist niemand freigeschaltet': 'Nobody is let through right now',
  'Wer sich am Portal anmeldet, steht hier mit seiner Adresse.': 'Whoever signs in at the portal appears here with their address.',
  'Endet': 'Ends',
  'in {minutes} Min.': 'in {minutes} min',
  'Freischaltung entfernen?': 'Remove the grant?',
  'Alle Freischaltungen entfernen?': 'Remove all grants?',
  '{email} kommt sofort nicht mehr durch, laufende TCP-Verbindungen werden getrennt. Eine neue Anmeldung bleibt möglich: soll sie das nicht, sperren Sie das Konto.':
    '{email} no longer gets through, effective at once, and open TCP connections are cut. They can sign in again: block the account to prevent that.',
  'Niemand kommt danach über das Captive Portal durch, bis zur nächsten Anmeldung. Laufende TCP-Verbindungen werden getrennt.':
    'Nobody gets through via the captive portal afterwards until they sign in again. Open TCP connections are cut.',
  'Die Freischaltung ist entfernt.': 'The grant is removed.',
  'Alle Freischaltungen sind entfernt.': 'All grants are removed.',
  'Freischaltung von {email} entfernen': 'Remove the grant of {email}',
  // Was darüber erreichbar ist
  'Darüber erreichbar': 'Reachable this way',
  'Ausgewählt wird am Ziel, unter Zugriff.': 'Chosen at the target, under Access.',
  'Noch kein Ziel': 'No target yet',
  'Schalten Sie an einem Ziel oder einer TCP-Weiterleitung „Angemeldete Adressen“ ein.': 'Switch on “Signed-in addresses” at a target or a TCP forward.',
  'Für': 'For',
  'Ohne Anmeldung am Portal': 'Without signing in at the portal',
  'Zu': 'Closed',
  'Zu für alle': 'Closed for everyone',
  'Andere Wege bleiben': 'Other ways remain',
  // Am Ziel und an der TCP-Weiterleitung
  'Angemeldete Adressen': 'Signed-in addresses',
  'angemeldeten Adressen': 'signed-in addresses',
  'Wer sich am Captive Portal anmeldet, kommt durch.': 'Whoever signs in at the captive portal gets through.',
  'Wer sich am Captive Portal anmeldet, dessen Internetanschluss kommt hier für eine begrenzte Zeit durch. Gedacht für alles, was sich nicht im Browser anmelden kann: SSH, Datenbanken, Apps.':
    'The internet connection of anyone who signs in at the captive portal gets through here for a limited time. Meant for everything that cannot sign in through a browser: SSH, databases, apps.',
  'Das {page} ist aus. Darüber kommt gerade niemand durch.': 'The {page} is off. Nobody gets through this way right now.',
  'Freigeschaltet wird der ganze Anschluss. Im Hotel, im Büro und im Mobilfunk teilen sich mehrere eine Adresse. Die Anmeldung des Dienstes selbst muss bleiben.':
    'The whole connection is let through. In hotels, offices and mobile networks several people share one address. The service must keep its own login.',
  'Erreichbar nach der Anmeldung am Captive Portal, sonst zu.': 'Reachable after signing in at the captive portal, otherwise closed.',
  'Nur erreichbar von {addresses} und von angemeldeten Adressen.': 'Only reachable from {addresses} and from signed-in addresses.',
  'Wählen Sie aus, wessen angemeldete Adressen durchkommen.': 'Choose whose signed-in addresses get through.',
  'Von diesen Adressen, und von angemeldeten.': 'From these addresses, and from signed-in ones.',
  // Protokoll
  'Am Captive Portal freigeschaltet': 'Let through by the captive portal',
  'Freischaltung beendet': 'Grant ended',
  'Freischaltung entfernt': 'Grant removed',
  'Captive Portal geändert': 'Captive portal changed',
  // Die öffentliche Seite
  'Danach ist die Adresse Ihres Anschlusses für eine begrenzte Zeit freigeschaltet.': 'The address of your connection is then let through for a limited time.',
  'Für Ihr Konto ist hier nichts freigegeben.': 'Nothing here is shared with your account.',
  'Ihre Adresse ist hier nicht zu erkennen, weil ein weiterer Proxy davor steht. Bitte den Betreiber informieren.':
    'Your address cannot be seen here because another proxy is in front. Please tell the operator.',
  'Sie sind freigeschaltet': 'You are let through',
  'Solange diese Seite offen ist, bleibt es dabei.': 'It stays that way while this page is open.',
  'Ihre Adressen': 'Your addresses',
  'noch {minutes} Min.': '{minutes} min left',
  'Damit erreichbar': 'What you can reach',
  'Freigeschaltet ist Ihr ganzer Anschluss. Wer im selben Netz ist, kommt auch durch.': 'Your whole connection is let through. Others on the same network get through too.',
  'Jetzt beenden': 'End now',
  'Beendet': 'Ended',
  'Ihre Adresse ist nicht mehr freigeschaltet.': 'Your address is no longer let through.',
  // Meldungen
  'Das Captive Portal ist nicht eingerichtet.': 'The captive portal is not set up.',
  'Es gibt schon ein Captive Portal. Mehr als eines geht nicht.': 'There already is a captive portal. Only one is possible.',
  'Diese DNS-Einträge fehlen noch: {records}. Legen Sie sie bei Ihrem Anbieter an.': 'These DNS records are still missing: {records}. Create them at your provider.',
  'Diese Dauer gibt es nicht. Möglich sind: {values} Minuten.': 'There is no such duration. Possible values: {values} minutes.',
  'An der Seite des Captive Portals lassen sich nur Domains und Gruppe ändern.': 'On the captive portal page only domains and group can be changed.',
  'Die Angaben zu den angemeldeten Adressen haben nicht die erwartete Form.': 'The details on signed-in addresses are not in the expected form.',
  'Über dieses Ziel ist die Oberfläche von Strix erreichbar ({url}). Neben den angemeldeten Adressen braucht es mindestens eine feste.':
    'The Strix interface is reached through this target ({url}). Besides the signed-in addresses it needs at least one fixed one.',
};
