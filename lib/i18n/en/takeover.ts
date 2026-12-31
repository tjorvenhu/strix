import type { Dictionary } from './index';

/** Ein HAProxy vom Host übernehmen (`lib/takeover/`) und die Probe auf anderen Ports. */
export const takeover: Dictionary = {
  // Läufe und Audit
  'Übernahme': 'Takeover',
  'Ports übergeben': 'Ports handed over',
  'HAProxy vom Host übernehmen': 'Take over HAProxy from the host',
  'HAProxy lauscht auf den eigentlichen Ports': 'HAProxy listens on the real ports',
  'Archiv für eine Übernahme geprüft': 'Archive for a takeover checked',
  'HAProxy vom Host übernommen': 'HAProxy taken over from the host',
  'Übernahme gescheitert': 'Takeover failed',
  'Von den Probeports umgestellt': 'Switched from the trial ports',
  'Umstellen von den Probeports gescheitert': 'Switching from the trial ports failed',
  'Zur Probe auf anderen Ports': 'On other ports for a trial',

  // Die Seite
  'Konfiguration und Zertifikate eines HAProxy, das schon läuft.': 'Configuration and certificates of an HAProxy that is already running.',
  'Die Übernahme konnte nicht geladen werden.': 'The takeover could not be loaded.',
  'Archiv': 'Archive',
  'Auf dem alten Server ausführen und die Datei hier hochladen.': 'Run this on the old server and upload the file here.',
  'Sie enthält private Schlüssel.': 'It contains private keys.',
  'Der Befehl liest nur, das alte HAProxy läuft weiter. Liegt acme.sh woanders als unter /root/.acme.sh, tragen Sie diesen Ordner ein, ohne den ersten Schrägstrich. Zertifikate ohne acme.sh kommen ebenfalls mit, Strix erneuert sie aber nicht.':
    'The command only reads, the old HAProxy keeps running. If acme.sh is somewhere other than /root/.acme.sh, enter that folder without the leading slash. Certificates without acme.sh come along too, but Strix does not renew them.',
  'Das Archiv ist größer als {max}. Für Konfiguration und Zertifikate ist das zu viel.':
    'The archive is larger than {max}. That is too much for a configuration and certificates.',
  'Im Archiv fehlen Dateien, die in der Konfiguration stehen: {files}. Nehmen Sie sie in den Befehl auf, falls HAProxy sie braucht.':
    'The archive lacks files named in the configuration: {files}. Add them to the command if HAProxy needs them.',
  '{path} (Zeile {line})': '{path} (line {line})',
  'Diese Einträge gibt es hier schon, im Archiv nicht. Sie fallen weg: {ids}.':
    'These entries exist here but not in the archive. They will be dropped: {ids}.',
  'Für diese Domains kommt kein gültiges Zertifikat mit: {domains}.': 'No valid certificate comes along for these domains: {domains}.',
  'Was bleibt und was Sie wissen sollten': 'What stays and what you should know',
  'Was Strix anpasst': 'What Strix adapts',
  'Ganze Datei': 'Whole file',
  'Kennung': 'ID',
  'Nach der Übernahme': 'After the takeover',
  'Bearbeitbar': 'Editable',
  'Erneuert Strix': 'Renewed by Strix',
  'Erneuern geht noch nicht': 'Cannot be renewed yet',
  'Erneuert niemand': 'Renewed by nobody',
  'Unterschied zur Datei des alten Servers (+{added}, -{removed})': 'Difference from the file of the old server (+{added}, -{removed})',
  'Zuerst zur Probe auf anderen Ports': 'First on other ports for a trial',
  'So läuft das alte HAProxy ungestört weiter, und Sie können jedes Ziel vorher prüfen. Auf die eigentlichen Ports stellen Sie danach unter „Ziele“ um.':
    'The old HAProxy keeps running undisturbed, and you can check every target first. Afterwards, switch to the real ports under “Targets”.',
  '{trial} statt {port}': '{trial} instead of {port}',
  'Auf Port {ports} lauscht auf diesem Server schon etwas. Ohne Probe nimmt HAProxy dort sofort einen Teil der Verbindungen an oder startet nicht.':
    'Something is already listening on port {ports} on this server. Without a trial, HAProxy immediately accepts part of the connections there or does not start.',
  'Einen Eintrag übernehmen': 'Take over one entry',
  '{count} Einträge übernehmen': 'Take over {count} entries',
  'Stattdessen einzelne Ziele importieren': 'Import individual targets instead',
  'HAProxy übernehmen?': 'Take over HAProxy?',
  'Konfiguration und Zertifikate aus dem Archiv ersetzen die hiesige Konfiguration. Zertifikate werden keine beantragt.':
    'Configuration and certificates from the archive replace the configuration here. No certificates are requested.',
  'Diese Einträge fallen weg: {ids}.': 'These entries will be dropped: {ids}.',
  'Scheitert ein Schritt, gilt wieder der Stand von jetzt.': 'If a step fails, the current state applies again.',
  'Übernahme nicht gestartet': 'Takeover not started',
  'HAProxy lehnt die Datei ab. Die Gründe stehen bei der Prüfung.': 'HAProxy rejects the file. The reasons are listed with the check.',
  'Das Archiv liegt nicht mehr bereit. Bitte laden Sie es erneut hoch.': 'The archive is no longer available. Please upload it again.',
  'Der Stand hat sich seit der Vorschau geändert. Bitte die Vorschau neu laden.': 'The state has changed since the preview. Please reload the preview.',
  'Dieser Knoten ist ein Hauptknoten. Eine Probe auf anderen Ports nähme auch die Folgeknoten vom Netz. Übernehmen Sie ohne Probe oder schalten Sie den Abgleich vorher ab.':
    'This node is a primary node. A trial on other ports would take the replicas offline as well. Take over without a trial or switch off the sync first.',
  'Für die Probe ist kein freier Port zu finden.': 'No free port can be found for the trial.',

  // Assistent
  'Strix löst ein HAProxy ab, das schon läuft? {link} geht auch ohne diesen Assistenten.':
    'Is Strix replacing an HAProxy that is already running? {link} works without this wizard.',
  'Die Übernahme': 'The takeover',

  // Probe auf anderen Ports
  'HAProxy läuft zur Probe auf anderen Ports': 'HAProxy is running on other ports for a trial',
  'Es lauscht auf {ports}. Besucher kommen so noch nicht an, und Zertifikate werden nicht erneuert.':
    'It listens on {ports}. Visitors do not arrive here yet, and certificates are not renewed.',
  'So prüfen Sie ein Ziel auf dem Server: {command}': 'To check a target on the server: {command}',
  'Auf die eigentlichen Ports umstellen': 'Switch to the real ports',
  'Auf die eigentlichen Ports umstellen?': 'Switch to the real ports?',
  'Auf Port {ports} lauscht gerade noch etwas anderes. Ist es ein HAProxy, das als root gestartet wurde, nehmen danach beide neue Verbindungen an, bis Sie das alte beenden. Teilt es den Port nicht, scheitert das Umstellen, und die Probe läuft weiter.':
    'Something else is still listening on port {ports}. If it is an HAProxy started as root, both accept new connections afterwards until you stop the old one. If it does not share the port, switching fails and the trial continues.',
  'HAProxy lädt neu und lauscht danach auf {ports}.': 'HAProxy reloads and then listens on {ports}.',
  'Umstellen nicht gestartet': 'Switching not started',
  'HAProxy lauscht schon auf den eigentlichen Ports.': 'HAProxy already listens on the real ports.',

  // Archiv
  'Das Archiv hat mehr als {count} Einträge.': 'The archive has more than {count} entries.',
  'Das Archiv enthält Namen außerhalb seines Ordners oder Geräte. Strix übernimmt es nicht.':
    'The archive contains names outside its folder or devices. Strix does not take it over.',
  '{path} ist ein Verweis auf {target}, und die Datei dahinter liegt nicht im Archiv. Mit dem Schalter -h packt tar die Dateien selbst ein.':
    '{path} is a link to {target}, and the file behind it is not in the archive. With the -h switch, tar packs the files themselves.',
  'Im Archiv fehlt haproxy.cfg.': 'The archive lacks haproxy.cfg.',
  'haproxy.cfg ist keine Textdatei.': 'haproxy.cfg is not a text file.',

  // Anpassungen und Hinweise je Zeile
  'Im Container läuft HAProxy im Vordergrund.': 'In the container, HAProxy runs in the foreground.',
  'Das Abbild startet HAProxy selbst mit einem Hauptprozess.': 'The image starts HAProxy with a master process itself.',
  'Eine PID-Datei liest im Container niemand.': 'Nobody reads a PID file in the container.',
  'HAProxy stellt hier selbst Zertifikate aus. Strix erneuert sie nicht und zeigt sie nicht an.':
    'HAProxy issues certificates itself here. Strix neither renews nor shows them.',
  'Im Abbild von HAProxy heißen Benutzer und Gruppe haproxy.': 'In the HAProxy image, user and group are named haproxy.',
  'Diesen Ordner gibt es im Abbild von HAProxy nicht, /var/lib/haproxy schon.': 'This folder does not exist in the HAProxy image, /var/lib/haproxy does.',
  'Ein weiterer Socket. Im Container liegt er an dieser Stelle, auf dem Server nicht.':
    'Another socket. It is at this location in the container, not on the server.',
  'Über diesen Socket liest Strix den Zustand der Ziele. Er liegt in dem Ordner, den beide Container teilen.':
    'Strix reads the state of the targets through this socket. It is in the folder both containers share.',
  'Den Syslog des Servers gibt es im Container nicht. Strix liest das Log von der Ausgabe von HAProxy.':
    'The syslog of the server does not exist in the container. Strix reads the log from the output of HAProxy.',
  'Strix liest das Log in dieser Form.': 'Strix reads the log in this format.',
  'Ob alle Zertifikate dieser Liste mitgekommen sind, zeigt die Prüfung durch HAProxy.':
    'The check by HAProxy shows whether all certificates in this list came along.',
  'Die Datei liegt außerhalb von /etc/haproxy. Sie kommt mit und liegt dann darin.':
    'The file is outside /etc/haproxy. It comes along and is then inside it.',
  'Diese Datei schreibt im Container niemand. HAProxy übergeht sie, wenn sie fehlt.':
    'Nobody writes this file in the container. HAProxy ignores it if it is missing.',
  'Das Ziel ist ein Socket auf dem Server. Der Container von HAProxy sieht ihn nicht.':
    'The target is a socket on the server. The HAProxy container does not see it.',
  'Hier steht eine Umgebungsvariable. Im Container ist sie nicht gesetzt.': 'This uses an environment variable. It is not set in the container.',
  'HAProxy lauscht hier auf einem Socket. Auf dem Server ist er danach nicht mehr da.':
    'HAProxy listens on a socket here. It will no longer exist on the server afterwards.',
  'Strix legt Zertifikate in /etc/haproxy/certs ab. Die vorhandenen liegen jetzt dort.':
    'Strix stores certificates in /etc/haproxy/certs. The existing ones are now there.',
  'Das Zertifikat liegt jetzt in /etc/haproxy/certs, unter dem Namen, unter dem Strix es erneuert.':
    'The certificate is now in /etc/haproxy/certs, under the name Strix renews it by.',
  'HAProxy lädt hier einzelne Zertifikate und nicht den Ordner. Das Zertifikat eines neuen Ziels lädt es erst, wenn hier crt /etc/haproxy/certs/ steht.':
    'HAProxy loads individual certificates here, not the folder. It loads the certificate of a new target only once this says crt /etc/haproxy/certs/.',
  'In global kommen die Zeilen dazu, über die Strix Log und Zustand liest.': 'The lines through which Strix reads log and state are added to global.',
  'In {section} kommt „option forwardfor“ dazu. Ohne die Zeile könnte jeder Besucher Strix eine falsche Adresse nennen.':
    '“option forwardfor” is added to {section}. Without this line, any visitor could give Strix a false address.',
  'Mit „if-none“ glaubt HAProxy die Adresse, die ein Besucher selbst mitschickt, und Strix mit ihm. Ohne dieses Wort stimmt sie.':
    'With “if-none”, HAProxy believes the address a visitor sends along, and Strix does too. Without this word the address is correct.',
  'Die Prüfung für Zertifikate nimmt Strix auf Port 8888 an.': 'Strix accepts the challenge for certificates on port 8888.',
  'HAProxy beantwortet die Prüfung für Zertifikate hier selbst. Bei Strix kommt sie nicht an.':
    'HAProxy answers the challenge for certificates itself here. It does not reach Strix.',
  'Die Prüfung für Zertifikate geht hier an ein anderes Ziel als Strix (127.0.0.1:8888).':
    'The challenge for certificates goes to a different target than Strix here (127.0.0.1:8888).',
  'Passwortsperre von {id}: Sperrseiten und Formularfeld tragen jetzt die Namen von Strix. Passwort und Cookie bleiben.':
    'Password lock of {id}: lock pages and form field now carry the names of Strix. Password and cookie stay.',
  'Die Passwortsperre von {id} weicht von der Form ab, die Strix schreibt. Sie wirkt weiter, lässt sich hier aber nicht ändern.':
    'The password lock of {id} differs from the form Strix writes. It keeps working but cannot be changed here.',
  'Die Zertifizierungsstelle {file} liegt jetzt bei denen von Strix.': 'The certificate authority {file} is now with those of Strix.',
  'Diese Zertifizierungsstelle kann Strix nicht verwalten. Sie bleibt, wo sie liegt.': 'Strix cannot manage this certificate authority. It stays where it is.',
  'Der Zugriffsschutz trägt jetzt die Namen von Strix und lässt sich hier ändern.': 'The access protection now carries the names of Strix and can be changed here.',
  'Der Zugriffsschutz mit dem Namen {name} weicht von der Form ab, die Strix schreibt. Er wirkt weiter, lässt sich hier aber nicht ändern.':
    'The access protection named {name} differs from the form Strix writes. It keeps working but cannot be changed here.',
  'Zertifikate heißen jetzt so, wie Strix sie erneuert: {files}.': 'Certificates are now named the way Strix renews them: {files}.',
  'Aus {count} Einträgen zur Erneuerung sind Befehle und Pfade des alten Servers entfernt. Strix legt Zertifikate selbst ab und lädt HAProxy neu.':
    'Commands and paths of the old server are removed from {count} renewal entries. Strix stores certificates and reloads HAProxy itself.',
  'Die Datei hat keine Gruppen, wie Strix sie anlegt. Ihre Ziele laufen weiter und lassen sich ansehen, aber nicht ändern. Der Import legt sie stattdessen als eigene Ziele an.':
    'The file has no groups as Strix creates them. Its targets keep running and can be viewed but not changed. The import creates them as separate targets instead.',
  'Der Abschnitt der globalen Einstellungen fehlt. Zugriffsschutz und globale Kopfzeilen lassen sich deshalb nicht ändern.':
    'The section of the global settings is missing. Access protection and global headers therefore cannot be changed.',
  'Die Schutzregeln fallen weg, solange experimentelle Funktionen unter „Allgemein“ ausgeschaltet sind.':
    'The protection rules are dropped as long as experimental features are switched off under “General”.',
  'Sperren auf Benutzer und angemeldete Adressen gelten nur für Konten, die es hier gibt. Prüfen Sie die Auswahl nach der Übernahme.':
    'Locks to users and signed-in addresses only count accounts that exist here. Check the selection after the takeover.',
  'Mindestens ein Ziel liegt auf dem Server selbst (127.0.0.1). Auf einem anderen Server ist es dort nicht erreichbar.':
    'At least one target is on the server itself (127.0.0.1). On another server it cannot be reached there.',
  'Beim Erneuern von {domain} lief bisher dieser Befehl. Strix führt ihn nicht aus.': 'So far, this command ran when {domain} was renewed. Strix does not run it.',
  'Der Schlüssel für den eigenen Nameserver fehlt im Archiv. Tragen Sie ihn unter „DNS“ neu ein.':
    'The key for your own name server is missing from the archive. Enter it again under “DNS”.',
  'Die Prüfung läuft über eine andere Domain (Alias). Richten Sie dafür unter Zertifikate, Ausstellung einen CNAME-Weg ein und stellen Sie das Zertifikat vor dem Ablauf neu aus.':
    'The check runs through another domain (alias). Set up a CNAME path for it under Certificates, Issuance and issue the certificate again before it expires.',
  'Den DNS-Anbieter {hook} kennt Strix nicht. Richten Sie einen anderen unter „DNS“ ein und stellen Sie das Zertifikat vor dem Ablauf neu aus.':
    'Strix does not know the DNS provider {hook}. Set up another one under “DNS” and issue the certificate again before it expires.',
  'Für {provider} fehlen Zugangsdaten. Tragen Sie sie unter „DNS“ ein.': 'Credentials for {provider} are missing. Enter them under “DNS”.',
  'Geprüft wird über Port 80, und diese Prüfung leitet die Datei nicht an Strix weiter.':
    'The challenge uses port 80, and the file does not forward it to Strix.',
  'Zu diesem Zertifikat gehört kein Eintrag von acme.sh. Es gilt wie hochgeladen, und niemand erneuert es.':
    'No acme.sh entry belongs to this certificate. It counts as uploaded, and nobody renews it.',
};
