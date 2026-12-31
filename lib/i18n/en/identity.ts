/** Anmeldung über fremde Anbieter (OIDC) und Benutzergruppen. */
export const identity: Record<string, string> = {
  /* Benutzer, Benutzergruppen */
  'Benutzergruppe': 'User group',
  'Benutzergruppen': 'User groups',
  'Benutzergruppe anlegen': 'Create user group',
  'Benutzergruppe bearbeiten': 'Edit user group',
  'Benutzergruppe entfernen?': 'Remove user group?',
  '„{name}“ verschwindet auch aus der Freigabe von Websites. Ihre Mitglieder kommen dort nur noch hinein, wenn sie selbst freigegeben sind.':
    '“{name}” also disappears from the websites it was allowed on. Its members only get in there if they are allowed themselves.',
  'Noch keine Benutzergruppe': 'No user group yet',
  'Geben Sie Websites für eine ganze Gruppe frei, statt für jedes Konto einzeln.': 'Allow a whole group on a website instead of each account separately.',
  'Mitglieder': 'Members',
  'Gruppe beim Anbieter': 'Group at the provider',
  'Keiner': 'None',
  'Technik': 'Engineering',
  'Die Benutzergruppe ließ sich nicht speichern.': 'The user group could not be saved.',
  'Was die Mitglieder in dieser Oberfläche dürfen. Eine eigene, höhere Rolle am Konto bleibt. Für die Freigabe von Websites braucht es keinen.':
    'What the members may do in this interface. A higher role on the account itself stays. Allowing websites does not need any.',
  'Gruppen bei {provider}': 'Groups at {provider}',
  'Wer dort in einer dieser Gruppen ist, gehört dazu. Entra schickt keine Namen: tragen Sie die Objekt-ID der Gruppe ein.':
    'Whoever is in one of these groups there belongs to it. Entra does not send names: enter the object ID of the group.',
  'Wer dort in einer dieser Gruppen ist, gehört dazu. Tragen Sie den Namen genau so ein, wie der Anbieter ihn schickt.':
    'Whoever is in one of these groups there belongs to it. Enter the name exactly as the provider sends it.',
  'Gruppe {index}': 'Group {index}',
  'Gruppe hinzufügen': 'Add group',
  'Außerdem einzelne Benutzer': 'Individual users as well',
  'Zur Sicherheit: Die Mitglieder dürfen danach alles.': 'For security: the members may do everything afterwards.',
  '1 Gruppe': '1 group',
  '{count} Gruppen': '{count} groups',
  'Benutzer suchen': 'Search users',
  'Kein Benutzer passt dazu.': 'No user matches.',
  'Durch {groups} darf das Konto mehr: {role}.': 'Through {groups} the account may do more: {role}.',
  'Leer lassen: Anmeldung nur über den Anbieter': 'Leave empty: sign-in only through the provider',
  'Keine Anmeldung, weder hier noch vor Websites. Gilt sofort.': 'No sign-in, neither here nor for websites. Applies immediately.',
  'Über {provider} kann sie sich ein neues anlegen. Soll sie draußen bleiben, sperren Sie das Konto.':
    'They can create a new one through {provider}. To keep them out, block the account.',
  'Durch eine Benutzergruppe. Eigene Rolle: {role}': 'Through a user group. Own role: {role}',
  'Den zweiten Faktor verlangt der Anbieter, nicht Strix.': 'The second factor is up to the provider, not Strix.',
  'Kein Passwort und kein Anbieter. Setzen Sie ein Passwort.': 'No password and no provider. Set a password.',
  'Kein Zugang': 'No access',
  'Gesperrt ist ein Konto oder nicht.': 'An account is either blocked or not.',
  'Dieses Konto ist gesperrt.': 'This account is blocked.',
  'Das ist das letzte Konto mit „Alles“ und eigenem Passwort. Es bleibt als Notzugang.':
    'This is the last account with “Everything” and its own password. It stays as the emergency access.',
  'Mehr als {max} Benutzergruppen gehen nicht.': 'No more than {max} user groups are possible.',
  'Eine Benutzergruppe mit dem Namen {name} gibt es schon.': 'A user group named {name} already exists.',
  'Diese Benutzergruppe gibt es nicht mehr.': 'This user group no longer exists.',
  'Der Name der Benutzergruppe fehlt oder ist zu lang.': 'The name of the user group is missing or too long.',
  'Der Name einer Benutzergruppe darf kein Komma enthalten.': 'The name of a user group must not contain a comma.',
  'Eine Benutzergruppe „{name}“ gibt es nicht.': 'There is no user group “{name}”.',
  'Einen der ausgewählten Benutzer gibt es nicht mehr, oder er ist gesperrt. Bitte die Auswahl prüfen.':
    'One of the selected users no longer exists or is blocked. Please check the selection.',
  'Eine der ausgewählten Benutzergruppen gibt es nicht mehr. Bitte die Auswahl prüfen.':
    'One of the selected user groups no longer exists. Please check the selection.',
  'Benutzergruppe angelegt': 'User group created',
  'Benutzergruppe geändert': 'User group changed',
  'Benutzergruppe entfernt': 'User group removed',

  /* Anbieter */
  'Anmeldung über OIDC': 'Sign-in with OIDC',
  'Entra, Google, Authentik, Keycloak. Steht unter „Benutzer“.': 'Entra, Google, Authentik, Keycloak. Found under “Users”.',
  'Anbieter anlegen': 'Create provider',
  'Anbieter bearbeiten': 'Edit provider',
  'Anbieter ausschalten?': 'Turn off provider?',
  'Anbieter entfernen?': 'Remove provider?',
  'Niemand meldet sich mehr über „{name}“ an. Wer kein Passwort hat, ist sofort abgemeldet, auch vor Websites.':
    'Nobody signs in through “{name}” any more. Anyone without a password is signed out immediately, including on websites.',
  'Niemand meldet sich mehr über „{name}“ an. Die Konten bleiben, ihre Verbindung zum Anbieter nicht.':
    'Nobody signs in through “{name}” any more. The accounts stay, their connection to the provider does not.',
  'Noch kein Anbieter': 'No provider yet',
  'Mit Entra, Google, Authentik, Keycloak oder einem anderen Dienst anmelden, hier und vor Websites.':
    'Sign in with Entra, Google, Authentik, Keycloak or another service, here and in front of websites.',
  'Strix braucht zuerst eine Adresse': 'Strix needs an address first',
  'Der Anbieter schickt nach der Anmeldung dorthin zurück.': 'The provider sends people back there after signing in.',
  'Neue Konten': 'New accounts',
  'Von selbst': 'Automatically',
  'Secret fehlt': 'Secret missing',
  'Mit dem Schlüssel dieses Servers nicht lesbar. Tragen Sie es neu ein.': 'Not readable with the key of this server. Enter it again.',
  '{name} eingeschaltet': '{name} turned on',
  'Weiterleitungs-URI': 'Redirect URI',
  'Name auf dem Knopf': 'Name on the button',
  'Steht auf jeder Anmeldeseite: „Mit … anmelden“.': 'Shown on every sign-in page: “Sign in with …”.',
  'Beim Anbieter eintragen': 'Enter at the provider',
  'Adresse des Anbieters': 'Address of the provider',
  'Der Aussteller (Issuer). Die Adresse mit /.well-known/openid-configuration geht auch.':
    'The issuer. The address with /.well-known/openid-configuration works too.',
  'Client-ID': 'Client ID',
  'Client-Secret': 'Client secret',
  'Verbindung prüfen': 'Check connection',
  'Die Verbindung ließ sich nicht prüfen.': 'The connection could not be checked.',
  'Neue Konten von selbst anlegen': 'Create new accounts automatically',
  'Sie dürfen erst einmal nichts: Websites geben Sie danach frei.': 'They may not do anything at first: you allow websites afterwards.',
  'Wer sich anmelden darf': 'Who may sign in',
  'Nur diese Mail-Domains': 'Only these mail domains',
  'Leer: jede. Gilt bei jeder Anmeldung, auch für Konten, die es schon gibt.': 'Empty: any. Applies to every sign-in, including accounts that already exist.',
  'Mail-Domain {index}': 'Mail domain {index}',
  'Mail-Domain hinzufügen': 'Add mail domain',
  'Nur diese Gruppen beim Anbieter': 'Only these groups at the provider',
  'Leer: jede. Wer dort aus der Gruppe fällt, kommt bei der nächsten Anmeldung nicht mehr herein.':
    'Empty: any. Whoever drops out of the group there cannot get in at the next sign-in.',
  'Angabe mit den Gruppen': 'Claim with the groups',
  'Unter welchem Namen der Anbieter die Gruppen schickt (Claim), meist groups. Bei Keycloak geht auch realm_access.roles.':
    'The name under which the provider sends the groups (claim), usually groups. For Keycloak, realm_access.roles works too.',
  'Den zweiten Faktor verlangt der Anbieter. Der in Strix eingerichtete gilt nur für die Anmeldung mit Passwort.':
    'The second factor is up to the provider. The one set up in Strix only applies to signing in with a password.',
  'Zur Sicherheit: Wer hier steht, entscheidet, wer hereinkommt.': 'For security: whoever is listed here decides who gets in.',
  '„{name}“ ist angelegt. Eine Probe zeigt, was er schickt.': '“{name}” is created. A trial shows what it sends.',
  'Der Anbieter ließ sich nicht speichern.': 'The provider could not be saved.',
  'Der Anbieter antwortet, kennt aber Client-ID oder Client-Secret nicht.': 'The provider answers but does not know the client ID or client secret.',
  'Der Anbieter antwortet und kennt diesen Client.': 'The provider answers and knows this client.',
  'Der Anbieter antwortet. Ob Client-ID und Secret stimmen, zeigt die Probe-Anmeldung nach dem Speichern.':
    'The provider answers. The trial sign-in after saving shows whether client ID and secret are right.',
  'Rückkehr vom Anbieter': 'Return from the provider',
  'Dorthin schickt der Anbieter nach der Anmeldung.': 'The provider sends people there after signing in.',
  'Diese eine Adresse steht beim Anbieter, auch für die Anmeldung vor Websites. Von außen offen ist nur dieser Pfad, nicht die Oberfläche.':
    'This one address is entered at the provider, also for signing in to websites. Only this path is open from outside, not the interface.',
  'Andere Domain': 'Different domain',
  'Nötig, wenn Besucher Ihrer Websites die Adresse von Strix nicht erreichen, etwa weil sie nur im eigenen Netz bekannt ist. Nehmen Sie die Domain eines Ziels, das von außen erreichbar ist.':
    'Needed if visitors of your websites cannot reach the address of Strix, for example because it is only known in your own network. Use the domain of a target that is reachable from outside.',
  'Gespeichert. Tragen Sie die neue Weiterleitungs-URI bei jedem Anbieter ein.': 'Saved. Enter the new redirect URI at every provider.',
  'Die Domain für die Rückkehr ist kein gültiger Name.': 'The domain for the return is not a valid name.',

  /* Probe */
  'Probe-Anmeldung': 'Trial sign-in',
  'Probe-Anmeldung bei {name}': 'Trial sign-in with {name}',
  'Die Probe ist gescheitert': 'The trial failed',
  'Die Probe ließ sich nicht beginnen.': 'The trial could not be started.',
  'Die Probe ließ sich nicht beginnen: {reason}': 'The trial could not be started: {reason}',
  'Die Probe geht nur unter der Adresse von Strix: {url}': 'The trial only works under the address of Strix: {url}',
  'Das Ergebnis der Probe ließ sich nicht laden.': 'The result of the trial could not be loaded.',
  'Das Ergebnis der Probe gibt es nicht mehr. Bitte noch einmal.': 'The result of the trial no longer exists. Please try again.',
  'Meldet ein verbundenes Konto an.': 'Signs in a connected account.',
  'Verbindet sich mit dem Konto zu dieser Adresse, außer es darf alles.': 'Connects to the account with this address, unless it may do everything.',
  'Legt ein neues Konto an.': 'Creates a new account.',
  'Geht nicht: Das Konto zu dieser Adresse gibt es schon, und der Anbieter bestätigt sie nicht. Verbinden geht unter „Konto“.':
    'Not possible: the account with this address already exists, and the provider does not verify it. Connect it under “Account”.',
  'Geht nicht: Neue Konten entstehen nur, wenn der Anbieter die E-Mail-Adresse bestätigt.': 'Not possible: new accounts are only created if the provider confirms the email address.',
  'Geht nicht: Es gibt noch kein Konto, und neue legt der Anbieter nicht an.': 'Not possible: there is no account yet, and the provider does not create new ones.',
  'Geht nicht: Die Mail-Domain ist nicht zugelassen.': 'Not possible: the mail domain is not allowed.',
  'Geht nicht: Der Anbieter bestätigt die Adresse nicht, und zugelassen sind nur bestimmte Mail-Domains.':
    'Not possible: the provider does not verify the address, and only certain mail domains are allowed.',
  'Geht nicht: Das Konto ist in keiner zugelassenen Gruppe.': 'Not possible: the account is not in an allowed group.',
  'Geht nicht: Der Anbieter gibt keine Auskunft über die Gruppen.': 'Not possible: the provider does not say anything about the groups.',
  'Adresse bestätigt': 'Address verified',
  'Gruppen beim Anbieter': 'Groups at the provider',
  'Keine Auskunft': 'Not stated',
  'Benutzergruppen in Strix': 'User groups in Strix',
  'Angaben im Token': 'Claims in the token',
  'Geändert hat die Probe nichts.': 'The trial changed nothing.',

  /* Konto und Anmeldung */
  'Mit {name} anmelden': 'Sign in with {name}',
  'Ihre Anmeldung darf dafür höchstens 15 Minuten her sein.': 'You must have signed in within the last 15 minutes for this.',
  'Der Anbieter hat Sie ohne neue Eingabe angemeldet. Klicken Sie auf „Neu anmelden“ und weisen Sie sich dort noch einmal aus.':
    'The provider signed you in without asking again. Click “Sign in again” and prove who you are there once more.',
  'Der Anbieter bestätigt Ihre E-Mail-Adresse nicht. Bestätigen Sie sie dort oder lassen Sie sich ein Konto anlegen.':
    'The provider does not confirm your email address. Confirm it there or have an account created for you.',
  'Ihre Anmeldung ist älter als 15 Minuten. Melden Sie sich dafür neu an.': 'You signed in more than 15 minutes ago. Sign in again for this.',
  'Das Konto ist verbunden. Sie können sich ab jetzt auch darüber anmelden.': 'The account is connected. From now on you can also sign in with it.',
  'Verbinden': 'Connect',
  'Verbinden fehlgeschlagen': 'Connecting failed',
  'Die Verbindung ließ sich nicht beginnen.': 'The connection could not be started.',
  'Die Verbindung ließ sich nicht beginnen: {reason}': 'The connection could not be started: {reason}',
  'Verbinden geht nur unter der Adresse von Strix: {url}': 'Connecting only works under the address of Strix: {url}',
  'Verbindung trennen?': 'Disconnect?',
  'Sie melden sich danach nur noch mit E-Mail und Passwort an, nicht mehr über {name}.': 'Afterwards you only sign in with email and password, no longer with {name}.',
  'Trennen': 'Disconnect',
  'Trennen fehlgeschlagen': 'Disconnecting failed',
  'Mit dem Konto bei einem dieser Anbieter anmelden statt mit Passwort. Den zweiten Faktor verlangt dann der Anbieter.':
    'Sign in with your account at one of these providers instead of a password. The second factor is then up to the provider.',
  'So melden Sie sich an. Ein eigenes Passwort haben Sie nicht.': 'This is how you sign in. You do not have a password of your own.',
  'Womit Sie sich außer mit dem Passwort anmelden.': 'What you sign in with besides the password.',
  '{email}, zuletzt {time}': '{email}, last {time}',
  'Nicht verbunden': 'Not connected',
  'Mit Anbieter verbinden': 'Connect to provider',
  'Weiter zum Anbieter': 'Continue to provider',
  'Zur Sicherheit: Danach kommt man auch darüber in Ihr Konto.': 'For security: afterwards your account can also be entered this way.',
  'Ihr Konto meldet sich über einen Anbieter an. Passkeys verwaltet er selbst.': 'Your account signs in through a provider. It manages passkeys itself.',
  'Diese Verbindung gibt es nicht mehr.': 'This connection no longer exists.',
  'Ihr Konto hat kein Passwort. Ohne diese Verbindung kämen Sie nicht mehr herein.': 'Your account has no password. Without this connection you could no longer get in.',
  'Einen Augenblick': 'One moment',
  'Ihr Zugang wird gerade eingerichtet. Versuchen Sie es in einer Minute noch einmal.': 'Your access is being set up. Try again in a minute.',
  'Die Anmeldung wurde beim Anbieter abgebrochen.': 'The sign-in was cancelled at the provider.',
  'Der Anbieter antwortet nicht oder hat die Anmeldung abgelehnt. Mit Passwort geht es weiter.':
    'The provider does not answer or refused the sign-in. Signing in with a password still works.',
  'Für Sie gibt es in Strix noch kein Konto. Wer Strix verwaltet, kann eines anlegen.': 'There is no account for you in Strix yet. Whoever manages Strix can create one.',
  'Ihr Konto beim Anbieter ist für diese Anmeldung nicht zugelassen.': 'Your account at the provider is not allowed to sign in here.',
  'Für Ihre Adresse gibt es schon ein Konto. Melden Sie sich mit Passwort an und verbinden Sie den Anbieter unter „Konto“.':
    'There is already an account for your address. Sign in with your password and connect the provider under “Account”.',
  'Der Anbieter hat keine E-Mail-Adresse mitgeschickt. Ohne sie gibt es kein Konto.': 'The provider did not send an email address. Without one there is no account.',
  'Neue Konten entstehen am Hauptknoten. Melden Sie sich dort einmal an.': 'New accounts are created on the main node. Sign in there once.',
  'Dieses Konto beim Anbieter ist schon mit einem anderen Benutzer verbunden.': 'This account at the provider is already connected to another user.',

  /* Einrichtung */
  'Bitte geben Sie zuerst die Domain der Oberfläche ein.': 'Please enter the domain of the interface first.',
  'Anmeldung über einen Anbieter': 'Sign-in with a provider',
  'Entra, Google, Authentik, Keycloak. Das geht auch später unter „Benutzer“.': 'Entra, Google, Authentik, Keycloak. You can also do this later under “Users”.',
  'Für Firmennetze: eigener Anmeldedienst, zweiter Knoten, eigene CA.': 'For company networks: your own sign-in service, a second node, your own CA.',
  'Ihr Konto mit Passwort bleibt der Zugang, falls der Anbieter ausfällt.': 'Your account with a password remains the way in if the provider fails.',
  'Danach die Anmeldung über den Anbieter ausprobieren': 'Then try signing in with the provider',

  /* Prüfungen am Anbieter */
  'Anbieter für die Anmeldung angelegt': 'Sign-in provider created',
  'Anbieter für die Anmeldung geändert': 'Sign-in provider changed',
  'Anbieter für die Anmeldung entfernt': 'Sign-in provider removed',
  'Konto beim Anbieter verbunden': 'Account at the provider connected',
  'Konto beim Anbieter getrennt': 'Account at the provider disconnected',
  'Das Zertifikat von {host} ist für Strix nicht gültig ({code}). Bei einer eigenen Zertifizierungsstelle laden Sie sie unter „Zertifikate“ hoch.':
    'The certificate of {host} is not valid for Strix ({code}). If you run your own certificate authority, upload it under “Certificates”.',
  '{host} ist nicht erreichbar{code}.': '{host} is not reachable{code}.',
  'Der Anbieter nennt eine Adresse ohne https://: {url}': 'The provider names an address without https://: {url}',
  'Unter {url} steht keine Auskunft eines OpenID-Anbieters (Status {status}). Prüfen Sie die Adresse.':
    'There is no OpenID provider information at {url} (status {status}). Check the address.',
  'Der Anbieter nennt sich {issuer}. Tragen Sie genau diese Adresse ein.': 'The provider calls itself {issuer}. Enter exactly this address.',
  'Der Anbieter nennt keine Schlüssel, mit denen sich seine Anmeldung prüfen lässt.': 'The provider names no keys to verify its sign-in with.',
  'Der Anbieter nimmt das Client-Secret nicht an. Ist es abgelaufen?': 'The provider does not accept the client secret. Has it expired?',
  'Der Anbieter hat die Anmeldung nicht bestätigt ({reason}).': 'The provider did not confirm the sign-in ({reason}).',
  'Das Token des Anbieters ist nicht gültig. Stimmt die Uhrzeit auf diesem Server?': 'The token of the provider is not valid. Is the time on this server right?',
  'Diesen Anbieter gibt es nicht mehr.': 'This provider no longer exists.',
  'Das Client-Secret ist zu lang.': 'The client secret is too long.',
  'Das Client-Secret fehlt.': 'The client secret is missing.',
  'Die Client-ID fehlt.': 'The client ID is missing.',
  'Einen Anbieter mit dem Namen {name} gibt es schon.': 'A provider named {name} already exists.',
  'Mehr als {max} Anbieter gehen nicht.': 'No more than {max} providers are possible.',
  'Zu viele Versuche. Bitte warten Sie fünf Minuten.': 'Too many attempts. Please wait five minutes.',
  'In der Adresse steht noch ein Platzhalter. Setzen Sie Ihren eigenen Wert ein.': 'The address still contains a placeholder. Replace it with your own value.',
  'Die Adresse des Anbieters ist keine gültige Adresse.': 'The address of the provider is not a valid address.',
  'Die Adresse des Anbieters beginnt mit https://.': 'The address of the provider starts with https://.',
  'Die Adresse des Anbieters besteht nur aus Domain und Pfad.': 'The address of the provider only consists of domain and path.',
  'Tragen Sie die Kennung Ihres Verzeichnisses (Tenant-ID) ein. Mit „common“ käme jedes Microsoft-Konto herein.':
    'Enter the ID of your directory (tenant ID). With “common”, any Microsoft account would get in.',
  'Der Name des Anbieters fehlt oder ist zu lang.': 'The name of the provider is missing or too long.',
  'Mehr als {max} Einträge gehen nicht.': 'No more than {max} entries are possible.',
  '„{domain}“ ist keine Mail-Domain. Erwartet wird zum Beispiel example.org.': '“{domain}” is not a mail domain. Expected is for example example.org.',
  'Der Name einer Gruppe ist zu lang.': 'The name of a group is too long.',
  'Ohne die Angabe mit den Gruppen lässt sich nicht nach Gruppen begrenzen.': 'Without the claim with the groups, limiting by group is not possible.',
  'Bei Google bekäme jeder mit einem Google-Konto ein Konto in Strix. Tragen Sie Ihre Mail-Domain ein.':
    'With Google, anyone with a Google account would get an account in Strix. Enter your mail domain.',

  /* Anleitung je Anbieter */
  'Im Entra Admin Center unter „App-Registrierungen“ eine neue Registrierung anlegen, nur für Konten in diesem Verzeichnis.':
    'In the Entra admin center, create a new registration under “App registrations”, only for accounts in this directory.',
  'Als Umleitungs-URI „Web“ wählen und die Adresse von hier eintragen.': 'Choose “Web” as the redirect URI and enter the address from here.',
  'Unter „Zertifikate und Geheimnisse“ einen geheimen Clientschlüssel anlegen und seinen Wert kopieren.':
    'Under “Certificates & secrets”, create a client secret and copy its value.',
  'Für Gruppen: unter „Tokenkonfiguration“ den Gruppenanspruch hinzufügen, am besten nur für zugewiesene Gruppen. Entra schickt Gruppen als Objekt-ID.':
    'For groups: add the groups claim under “Token configuration”, preferably only for assigned groups. Entra sends groups as object IDs.',
  'In der Google Cloud Console unter „APIs und Dienste“ eine OAuth-Client-ID vom Typ „Webanwendung“ anlegen.':
    'In the Google Cloud console, create an OAuth client ID of type “Web application” under “APIs & Services”.',
  'Die Adresse von hier als autorisierte Weiterleitungs-URI eintragen.': 'Enter the address from here as an authorized redirect URI.',
  'Google schickt keine Gruppen. Begrenzen Sie neue Konten auf Ihre Mail-Domain.': 'Google does not send groups. Limit new accounts to your mail domain.',
  'Unter „Anwendungen“ eine Anwendung mit einem Anbieter vom Typ OAuth2/OpenID anlegen, Client-Typ „Vertraulich“.':
    'Under “Applications”, create an application with an OAuth2/OpenID provider, client type “Confidential”.',
  'Die Adresse von hier als Weiterleitungs-URI eintragen, genauer Vergleich.': 'Enter the address from here as the redirect URI, strict match.',
  'Einen Signaturschlüssel auswählen. Gruppen schickt Authentik mit dem Bereich „profile“ von selbst.':
    'Select a signing key. Authentik sends groups with the “profile” scope by itself.',
  'Im Realm einen Client vom Typ OpenID Connect anlegen und „Client authentication“ einschalten.':
    'In the realm, create a client of type OpenID Connect and turn on “Client authentication”.',
  'Die Adresse von hier unter „Valid redirect URIs“ eintragen.': 'Enter the address from here under “Valid redirect URIs”.',
  'Für Gruppen: am Client einen Mapper „Group Membership“ mit dem Namen groups anlegen, „Full group path“ aus.':
    'For groups: add a “Group Membership” mapper named groups to the client, “Full group path” off.',
  'Beim Anbieter eine Anwendung für OpenID Connect mit Client-Secret anlegen (Authorization Code).':
    'At the provider, create an OpenID Connect application with a client secret (authorization code).',
  'Die Adresse von hier als Weiterleitungs-URI eintragen.': 'Enter the address from here as the redirect URI.',
};
