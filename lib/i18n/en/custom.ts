/** Eigene HAProxy-Zeilen an einem Ziel. */
export const custom: Record<string, string> = {
  'Eigene HAProxy-Zeilen': 'Custom HAProxy lines',
  'Eigene Zeilen': 'Custom lines',
  'Als eigene Zeile übernommen: {line}': 'Kept as a custom line: {line}',
  '{rule}: eigene Zeilen an einer Pfad-Regel kennt Strix nicht.': '{rule}: Strix does not support custom lines on a path rule.',
  'An diesem Ziel stehen eigene HAProxy-Zeilen, siehe Erweitert.': 'This target has custom HAProxy lines, see Advanced.',
  'Für alles, wofür es hier kein Feld gibt.': 'For everything there is no field for.',
  'Für alles, wofür es hier kein Feld gibt. Strix lässt jede Zeile vor dem Speichern von HAProxy prüfen und zeigt, was sich an der Konfiguration ändert.':
    'For everything there is no field for. Before saving, Strix has HAProxy check every line and shows what changes in the configuration.',
  'Ändern darf sie nur, wer „Alles“ darf.': 'Only accounts with “Everything” may change them.',
  'Am Ziel': 'At the target',
  'Jede Zeile, die HAProxy in einem Backend kennt: Zeitgrenzen, Regeln für Anfragen und Antworten, Komprimierung. Pfad-Regeln haben ihr eigenes Ziel und bekommen sie nicht.':
    'Any line HAProxy knows in a backend: timeouts, rules for requests and responses, compression. Path rules have a target of their own and do not get them.',
  'Vor dem Ziel': 'Before the target',
  'Regeln mit http-request, die gelten, bevor eine Anfrage zum Ziel oder zu einer Pfad-Regel geht, aber erst nach der Sperre. Auf die Domains dieses Ziels begrenzt Strix sie selbst.':
    'http-request rules that apply before a request goes to the target or to a path rule, but only after the lock. Strix limits them to the domains of this target itself.',
  'Zeile {line}': 'Line {line}',
  'Das ändert sich an der Konfiguration': 'What changes in the configuration',
  'HAProxy kennt „{word}“ hier nicht.': 'HAProxy does not know “{word}” here.',
  'HAProxy kennt „{word}“ hier nicht. Gemeint ist vielleicht „{guess}“.': 'HAProxy does not know “{word}” here. Perhaps “{guess}” is meant.',
  'HAProxy lehnt eine der eigenen Zeilen ab.': 'HAProxy rejects one of the custom lines.',
  'HAProxy lehnt die Konfiguration ab: {detail}': 'HAProxy rejects the configuration: {detail}',
  'Die eigenen Zeilen ließen sich nicht prüfen.': 'The custom lines could not be checked.',
  'Eigene HAProxy-Zeilen ändert nur, wer „Alles“ darf.': 'Only accounts and keys with “Everything” may change custom HAProxy lines.',
  'Das Ziel gibt es nicht mehr.': 'This target no longer exists.',
  'Eigene Zeilen gibt es nur an einem Ziel mit Servern.': 'Custom lines are only possible at a target with servers.',
  'Die Zeile ist zu lang. Erlaubt sind {max} Zeichen.': 'The line is too long. {max} characters are allowed.',
  'Die Zeile enthält ein Steuerzeichen.': 'The line contains a control character.',
  'Dieser Kommentar ist Strix vorbehalten.': 'This comment is reserved for Strix.',
  'Anweisungen mit einem Punkt am Anfang sind hier nicht möglich.': 'Directives starting with a dot are not possible here.',
  '„{word}“ beginnt einen neuen Abschnitt. Hier gehen nur Zeilen für dieses Ziel.': '“{word}” starts a new section. Only lines for this target are possible here.',
  'Ein Kommentar steht in einer eigenen Zeile. Ein # im Wert gehört in Anführungszeichen.': 'Comments go on a line of their own. A # inside a value needs quotation marks.',
  'Umgebungsvariablen sind hier nicht möglich. Ein $ im Wert braucht einen Schrägstrich davor: \\$.': 'Environment variables are not possible here. A $ inside a value needs a backslash before it: \\$.',
  'Lua ist hier nicht möglich.': 'Lua is not possible here.',
  '„{word}“ schreibt Strix selbst. Dafür gibt es ein Feld am Ziel.': 'Strix writes “{word}” itself. There is a field for it at the target.',
  'Die Zeile nennt eine Kennung, die Strix selbst benutzt.': 'The line names an identifier Strix uses itself.',
  'Hier geht nur http-request. Regeln für Antworten gehören in die Zeilen am Ziel.': 'Only http-request is possible here. Rules for responses go into the lines at the target.',
  'Den Host darf hier nichts ändern: danach entscheidet HAProxy, welches Ziel antwortet, und damit, welche Sperre gilt.':
    'Nothing may change the host here: HAProxy uses it afterwards to choose which target answers, and with it which lock applies.',
  'Schreiben Sie statt „unless“ ein „if“ mit einem Ausrufezeichen vor der Bedingung.': 'Instead of “unless”, write “if” with an exclamation mark before the condition.',
  'Nach „if“ fehlt die Bedingung.': 'The condition after “if” is missing.',
  'Mehr als {max} Zeilen gehen hier nicht.': 'No more than {max} lines are possible here.',
  'Eine Zeile ändert den Pfad. Gesperrte und offene Pfade prüft HAProxy vorher, am ursprünglichen: ein gesperrter kann danach trotzdem ankommen.':
    'One line changes the path. HAProxy checks locked and open paths before that, on the original one: a locked path can still arrive afterwards.',
  'Eine Zeile ändert die Adresse des Besuchers. Das Ziel hält dann vielleicht jemand anderen für den Absender.':
    'One line changes the address of the visitor. The target may then take someone else for the sender.',
  'Eine Zeile ändert, als wer jemand beim Ziel ankommt. Prüfen Sie, dass sich darüber niemand als ein anderer ausgibt.':
    'One line changes who a visitor is at the target. Make sure nobody can pretend to be someone else through it.',
  'Eine Zeile liefert eine Datei vom Server aus. Jeder Besucher bekommt sie zu sehen.': 'One line serves a file from the server. Every visitor gets to see it.',
};
