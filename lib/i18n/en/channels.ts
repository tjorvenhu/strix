import type { Dictionary } from './index';

/** Kanäle der Benachrichtigungen neben der Mail: Reiter „Kanäle“, Routen, Nachrichten. */
export const channels: Dictionary = {
  /* ── Reiter „Kanäle“ (`components/notifications/`) ── */
  'Kanäle': 'Channels',
  'Kanal': 'Channel',
  'Die Kanäle konnten nicht geladen werden.': 'The channels could not be loaded.',
  'Keiner eingeschaltet': 'None turned on',
  '{count} eingeschaltet, {failed} mit Fehler': '{count} turned on, {failed} with an error',
  '{count} eingeschaltet': '{count} turned on',
  'Meldungen an Slack, Teams, Telegram und andere Dienste.': 'Alerts to Slack, Teams, Telegram, and other services.',
  'Je Kanal gilt eine eigene Auswahl an Ereignissen, unabhängig von den Schaltern für die Mail. Dieselbe Sache kommt auch hier höchstens einmal am Tag. Die Nachrichten gehen in der Sprache hinaus, die unter „Empfänger“ für die Mails gewählt ist.':
    'Each channel has its own selection of events, independent of the switches for email. The same thing arrives at most once a day here too. Messages use the language chosen for emails under “Recipients”.',
  'Noch kein Kanal': 'No channel yet',
  'Legen Sie einen Kanal an, damit Ausfälle und Fehler auch in Ihrem Chat ankommen.':
    'Create a channel so that outages and errors also reach your chat.',
  'Zuletzt gesendet: {when}': 'Last delivered: {when}',
  'Eingeschaltet': 'Turned on',
  '{count} von {total} Ereignissen': '{count} of {total} events',
  'Test senden': 'Send test',
  '{name} bearbeiten': 'Edit {name}',
  'Zugang nicht lesbar': 'Credentials not readable',
  'Gescheitert': 'Failed',
  'Zugestellt': 'Delivered',
  'Noch nichts gesendet': 'Nothing sent yet',
  '{name} hat die Testnachricht angenommen.': '{name} accepted the test message.',
  'Kanal entfernen?': 'Remove channel?',
  'An „{name}“ gehen danach keine Meldungen mehr. Der gespeicherte Zugang wird entfernt.':
    '“{name}” will no longer receive alerts. The saved credentials are removed.',
  'Der Kanal ließ sich nicht entfernen.': 'The channel could not be removed.',
  '„{name}“ ist entfernt.': '“{name}” is removed.',

  /* ── Dialog eines Kanals ── */
  'Kanal anlegen': 'Create channel',
  'Kanal bearbeiten': 'Edit channel',
  'Bereitschaft': 'On-call',
  'Es fehlt noch der Name des Kanals.': 'The channel name is still missing.',
  'Es fehlt noch der Zugang zum Dienst.': 'The credentials for the service are still missing.',
  'Wählen Sie mindestens ein Ereignis.': 'Choose at least one event.',
  '„{name}“ ist gespeichert.': '“{name}” is saved.',
  '„{name}“ ist angelegt. Ein Test zeigt, ob die Nachricht ankommt.': '“{name}” is created. A test shows whether the message arrives.',
  'Der Kanal ließ sich nicht speichern.': 'The channel could not be saved.',
  'Gespeichert. Leer lassen, um nichts zu ändern.': 'Saved. Leave empty to keep it.',
  'Erzeugen': 'Generate',
  'Jetzt kopieren. Nach dem Speichern zeigt Tyto ihn nicht mehr.': 'Copy it now. Tyto does not show it again after saving.',
  'Die Auswahl gilt nur für diesen Kanal. Wozu eine Mail hinausgeht, steht im Reiter „Ereignisse“.':
    'The selection applies to this channel only. Which events trigger an email is set in the “Events” tab.',
  'Webhook-Adresse': 'Webhook address',
  'In Slack eine App mit „Incoming Webhooks“ anlegen, dem Channel zuordnen und die Adresse kopieren.':
    'In Slack, create an app with “Incoming Webhooks”, assign it to the channel, and copy the address.',
  'In Mattermost unter „Integrationen“ einen eingehenden Webhook anlegen und die Adresse kopieren.':
    'In Mattermost, create an incoming webhook under “Integrations” and copy the address.',
  'In den Einstellungen des Channels unter „Integrationen“ einen Webhook anlegen und die Adresse kopieren.':
    'In the channel settings, create a webhook under “Integrations” and copy the address.',
  'In Teams beim Channel unter „Workflows“ die Vorlage für eingehende Webhooks wählen und die Adresse kopieren.':
    'In Teams, choose the template for incoming webhooks under “Workflows” of the channel and copy the address.',
  'Token des Bots': 'Bot token',
  'Den Token nennt @BotFather in Telegram, sobald der Bot angelegt ist.': '@BotFather in Telegram shows the token once the bot is created.',
  'Chat-ID': 'Chat ID',
  'Die Nummer des Chats oder der Name eines öffentlichen Channels mit @ davor. Der Bot muss dort Mitglied sein.':
    'The number of the chat, or the name of a public channel with @ in front. The bot must be a member there.',
  'Allgemeiner Webhook': 'Generic webhook',
  'Tyto schickt JSON per POST. Mit http:// geht es nur an Adressen im eigenen Netz.':
    'Tyto sends JSON via POST. http:// only works for addresses in your own network.',
  'Schlüssel für die Signatur': 'Signing key',
  'Damit prüft der Empfänger, dass die Nachricht von Tyto kommt und keine Wiederholung ist. Er braucht denselben Schlüssel, mindestens 16 Zeichen.':
    'The receiver uses it to check that the message comes from Tyto and is not a replay. It needs the same key, at least 16 characters.',

  /* ── Prüfung der Eingabe (`lib/notifications/channels.ts`, `channel-access.ts`) ── */
  'Diese Art von Kanal gibt es nicht.': 'This type of channel does not exist.',
  'Der Kanal braucht einen Namen.': 'The channel needs a name.',
  'Der Name des Kanals hat höchstens {max} Zeichen, in einer Zeile.': 'The channel name has at most {max} characters, on one line.',
  'Die Ereignisse eines Kanals sind eine Liste.': 'The events of a channel are a list.',
  'Der Schalter eines Kanals kennt nur an und aus.': 'The switch of a channel is either on or off.',
  'Einen Kanal mit dem Namen {name} gibt es schon.': 'A channel named {name} already exists.',
  'Diesen Kanal gibt es nicht mehr.': 'This channel no longer exists.',
  'Mehr als {max} Kanäle gehen nicht.': 'More than {max} channels are not possible.',
  'Die Webhook-Adresse fehlt.': 'The webhook address is missing.',
  'Die Webhook-Adresse ist zu lang.': 'The webhook address is too long.',
  'Die Webhook-Adresse ist keine gültige URL.': 'The webhook address is not a valid URL.',
  'Die Webhook-Adresse darf keinen Benutzernamen und kein Passwort enthalten.':
    'The webhook address must not contain a username or password.',
  'Die Webhook-Adresse beginnt mit https://.': 'The webhook address starts with https://.',
  'Die Webhook-Adresse beginnt mit https:// oder, im eigenen Netz, mit http://.':
    'The webhook address starts with https:// or, in your own network, with http://.',
  'Mit http:// geht es nur an Adressen im eigenen Netz. Nach außen braucht es https://.':
    'http:// only works for addresses in your own network. Anything outside needs https://.',
  'Der Token des Bots fehlt.': 'The bot token is missing.',
  'Der Token des Bots hat nicht die Form, die Telegram vergibt.': 'The bot token does not have the form Telegram issues.',
  'Die Chat-ID fehlt.': 'The chat ID is missing.',
  'Die Chat-ID ist eine Zahl oder ein Name mit @ davor.': 'The chat ID is a number or a name with @ in front.',
  'Der Schlüssel für die Signatur fehlt.': 'The signing key is missing.',
  'Der Schlüssel für die Signatur hat {min} bis {max} Zeichen.': 'The signing key has {min} to {max} characters.',

  /* ── Warum eine Nachricht nicht ankam (`channel-transport.ts`, `channel-delivery.ts`) ── */
  'Der gespeicherte Zugang ist nicht lesbar. Bitte neu eintragen.': 'The saved credentials are not readable. Please enter them again.',
  'Die Nachricht ließ sich nicht erstellen.': 'The message could not be created.',
  'Der Name des Servers lässt sich nicht auflösen.': 'The server name cannot be resolved.',
  'Der Server nimmt keine Verbindung an.': 'The server refuses the connection.',
  'Der Server ist nicht erreichbar.': 'The server is unreachable.',
  'Der Server hat die Verbindung abgebrochen.': 'The server closed the connection.',
  'Das Zertifikat des Servers ist nicht gültig ({code}).': 'The server certificate is not valid ({code}).',
  'Die Verbindung ist gescheitert ({code}).': 'The connection failed ({code}).',
  'Status {status}: Der Server leitet weiter, und Tyto folgt keiner Weiterleitung.':
    'Status {status}: The server redirects, and Tyto does not follow redirects.',
  'Status {status}: {reason}': 'Status {status}: {reason}',
  'Status {status}': 'Status {status}',
  'Keine Antwort innerhalb von {seconds} Sekunden.': 'No response within {seconds} seconds.',

  /* ── Was in der Nachricht steht (`channel-message.ts`) ── */
  '{list} und {count} weitere': '{list} and {count} more',
  'Hochgeladene Zertifikate erneuert niemand von selbst.': 'Nobody renews uploaded certificates automatically.',
  'Die Erneuerung über acme.sh ist bisher nicht gelungen.': 'Renewal through acme.sh has not succeeded so far.',
  'Nach dem Ablauf lehnt HAProxy die Ziele ab, die dagegen prüfen.': 'After expiry, HAProxy rejects the targets that are checked against it.',
  'Verbindungen über diese Weiterleitung kommen nicht zustande.': 'Connections through this forward fail.',
  'Anfragen bekommen eine Fehlerseite.': 'Requests get an error page.',
  '{up} von {total} Zielen antworten.': '{up} of {total} targets respond.',
  'Über diesen Server ist keine Domain und keine Weiterleitung erreichbar.': 'No domain and no forward is reachable through this server.',
  'Läuft: {current}. Verfügbar: {latest}.': 'Running: {current}. Available: {latest}.',
  'Das Update ist ohne Fehler durchgelaufen.': 'The update completed without errors.',
  'Der Empfänger nimmt nichts an. Die Einträge bleiben in Tyto und gehen später hinaus.':
    'The receiver accepts nothing. The entries stay in Tyto and are sent later.',
  'HAProxy lässt jede Anfrage ungeprüft durch. WAF und Sperren wirken nicht.':
    'HAProxy lets every request through unchecked. WAF and bans have no effect.',
  'Die WAF prüft keine Anfrage, und es entstehen keine neuen Sperren.': 'The WAF checks no requests, and no new bans are created.',
  'WAF-Treffer: {waf}. Erkannt im Log: {scenario}. Verschiedene Adressen: {sources}.':
    'WAF hits: {waf}. Detected in the log: {scenario}. Different addresses: {sources}.',
  'Testnachricht von Tyto': 'Test message from Tyto',
  'Der Kanal funktioniert. Benachrichtigungen kommen ab jetzt hier an.': 'The channel works. Notifications will arrive here from now on.',

  /* ── Protokoll ── */
  'Kanal für Benachrichtigungen angelegt': 'Notification channel created',
  'Kanal für Benachrichtigungen geändert': 'Notification channel changed',
  'Kanal für Benachrichtigungen entfernt': 'Notification channel removed',
  'Testnachricht an einen Kanal gesendet': 'Test message to a channel sent',
  'Testnachricht an einen Kanal gescheitert': 'Test message to a channel failed',
};
