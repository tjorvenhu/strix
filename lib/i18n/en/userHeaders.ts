/** Den angemeldeten Benutzer als Kopfzeilen an das Ziel weitergeben (`lib/haproxy/user-headers.ts`). */
export const userHeaders: Record<string, string> = {
  'Benutzer an das Ziel weitergeben': 'Pass the user on to the target',
  'Die Anwendung bekommt mit jeder Anfrage, wer angemeldet ist, und braucht keine eigene Anmeldung. Sie muss das können, oft heißt es dort „Proxy-Authentifizierung“ oder „Trusted Header“. Als Benutzer kommt die E-Mail-Adresse an. Wer ohne Anmeldung durchkommt, kommt ohne diese Angaben an.':
    'With every request the application learns who is signed in and needs no sign-in of its own. It has to support this, often under the name “proxy authentication” or “trusted header”. The user arrives as the email address. Whoever gets through without signing in arrives without these details.',
  'Das Ziel erfährt nicht, wer angemeldet ist.': 'The target does not learn who is signed in.',
  'Das Ziel erfährt, wer angemeldet ist.': 'The target learns who is signed in.',
  'Ohne Anmeldung bekommt das Ziel keinen Benutzer.': 'Without a sign-in the target receives no user.',
  'Das Ziel darf nur über Strix erreichbar sein. Wer es direkt aufruft, kann sich dort als jeder Benutzer ausgeben.':
    'The target must only be reachable through Strix. Anyone who calls it directly can pose as any user there.',
  'Nicht weitergeben': 'Do not pass on',
  'Die Namen der Kopfzeilen, wie die Anwendung sie erwartet.': 'The header names as the application expects them.',
  'Benutzer in Kopfzeilen': 'User in headers',
  'Das Ziel bekommt den angemeldeten Benutzer: {names}': 'The target receives the signed-in user: {names}',
  'Nennen Sie mindestens eine Kopfzeile, in der der Benutzer an das Ziel geht.': 'Name at least one header that carries the user to the target.',
  'In der Kopfzeile „{name}“ lässt sich kein Benutzer weitergeben. Nehmen Sie einen Namen wie Remote-User.':
    'The header “{name}” cannot carry a user. Use a name like Remote-User.',
  'Die Kopfzeile {name} steht zweimal beim Weitergeben des Benutzers.': 'The header {name} appears twice for passing on the user.',
  '{name} steht auch in den Headern der Anfrage und überschriebe dort den Benutzer.':
    '{name} is also in the request headers and would overwrite the user there.',
  'Den Benutzer weitergeben geht nur an einem Ziel, an dem sich Benutzer anmelden. Wählen Sie unter „Zugriff“ zuerst „Benutzer“.':
    'Passing on the user only works on a target where users sign in. Choose “Users” under “Access” first.',
  '{file} ließ sich nicht schreiben: {detail}': '{file} could not be written: {detail}',
};
