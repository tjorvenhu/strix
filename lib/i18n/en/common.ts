import type { Dictionary } from './index';

/** Was mehrere Bereiche brauchen: Knöpfe, Zustände, allgemeine Meldungen des Servers. */
export const common: Dictionary = {
  // Knöpfe und kurze Wörter
  'Abbrechen': 'Cancel',
  'Bestätigen': 'Confirm',
  'Speichern': 'Save',
  'Speichern…': 'Saving…',
  'Entfernen': 'Remove',
  'Umbenennen': 'Rename',
  'Kopieren': 'Copy',
  'Kopiert': 'Copied',
  'Weiter': 'Next',
  'Zurück': 'Back',
  'Einrichten': 'Set up',
  'Abschalten': 'Turn off',
  'Prüfen…': 'Checking…',
  'Dialog schließen': 'Close dialog',
  'oder': 'or',

  // Felder
  'Name': 'Name',
  'Passwort': 'Password',
  'E-Mail-Adresse': 'Email address',
  'Code': 'Code',

  // Zustände
  'Unbekannt': 'Unknown',
  'Eingerichtet': 'Set up',
  'Nicht eingerichtet': 'Not set up',
  'Läuft': 'Running',
  'Erfolgreich': 'Succeeded',
  'Mit Hinweisen': 'With warnings',
  'Fehlgeschlagen': 'Failed',
  'Abgebrochen': 'Canceled',
  'Update': 'Update',

  // Meldungen, die jede Route geben kann (`lib/api.ts`)
  'Nicht authentifiziert': 'Not signed in',
  'Ungültiger CSRF-Token': 'Invalid CSRF token',
  'Diesen API-Key gibt es nicht.': 'This API key does not exist.',
  '2FA-Verifizierung erforderlich': 'Second factor required',
  'Ungültiger Request-Body': 'Invalid request body',
  'Der Rumpf der Anfrage braucht Content-Type: application/json.': 'The request body needs Content-Type: application/json.',
  'Zu viele Versuche. Bitte warten Sie 15 Minuten.': 'Too many attempts. Please wait 15 minutes.',
  'Zu viele Versuche. Bitte warten Sie 5 Minuten.': 'Too many attempts. Please wait 5 minutes.',
  'Die Anfrage ist fehlgeschlagen.': 'The request failed.',
  'Der Vorgang ist fehlgeschlagen.': 'The operation failed.',
  'Kopieren nicht möglich. Bitte von Hand markieren.': 'Copying is not possible. Please select the text by hand.',
  'Hochladen fehlgeschlagen': 'Upload failed',
  // Von mehreren Bereichen gebraucht
  'Die Passwörter stimmen nicht überein.': 'The passwords do not match.',
  'Passwort wiederholen': 'Repeat password',
  'Die Einrichtung ließ sich nicht starten.': 'Setup could not be started.',
  'Mindestens 10 Zeichen mit Groß- und Kleinbuchstaben und einer Zahl.': 'At least 10 characters with uppercase and lowercase letters and a digit.',
  'Wert': 'Value',
  'Erneut versuchen': 'Try again',
  // Zertifikate: hochladen, eigener ACME-Server, eigener DNS-Server
  "hochgeladen": "uploaded",

  // Mehrere Seiten
  'Live-Verkehr': 'Live traffic',
  'Bestandteile und Betrieb': 'Components and operation',
  Anpassen: 'Customize',
  'Übersicht anpassen': 'Customize overview',
  'Reihenfolge und sichtbare Bereiche gelten für diesen Browser.': 'Order and visible sections apply to this browser.',
  'Nach oben': 'Move up',
  'Nach unten': 'Move down',
  Vorgabe: 'Default',
  Regeln: 'Rules',
  'Zugriff und Schutz': 'Access and protection',
  Erweitert: 'Advanced',
  '1 Stunde': '1 hour',
  Freigeben: 'Allow',
  'Von Hand': 'By hand',
  Von: 'From',
  Aus: 'Off',
  '{name} einschalten': 'Switch on {name}',
  Verkehr: 'Traffic',
  '{count} Zeile': '{count} line',
  '{count} Zeilen': '{count} lines',
  Bereich: 'Area',
};
