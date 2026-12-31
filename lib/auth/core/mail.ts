/**
 * Die Nachrichten, die Better-Auth verschickt.
 *
 * Zwei Regeln, beide keine Geschmacksfrage:
 *
 * **Die Adresse steht lesbar da.** Eine Nachricht mit einem Knopf, dessen Ziel
 * man nicht sieht, ist genau die Form, in der Betrugsmails auftreten. Ein
 * sichtbarer Link ist prüfbar — und wer gelernt hat, auf die Adresse zu
 * schauen, soll das auch bei diesen Mails können. Der Text hier ist deshalb
 * reiner Text, und die HTML-Fassung in `lib/auth/mail.ts` nennt die Adresse
 * noch einmal unter dem Knopf.
 *
 * **Der Text nennt die Gültigkeitsdauer und was zu tun ist, wenn es nicht der
 * Empfänger war.** Wer eine solche Mail bekommt, ohne sie angefordert zu
 * haben, hat genau eine Frage, und die soll dort beantwortet stehen statt in
 * einem Hilfeartikel.
 *
 * Unterschrieben wird mit dem Namen der Anwendung. Strix betreibt, wer es
 * installiert hat: wer unsicher ist, wird an den Betreiber der Installation
 * verwiesen, nicht an eine Firma.
 *
 * Deutsch und Englisch (`MailContext.locale`, Vorgabe Deutsch). Better-Auth
 * ruft ohne Sprache auf; welche gilt, entscheidet der Versand
 * (`lib/auth/mail.ts`) und baut die Mail mit `mailInLocale` neu.
 */

import { createTranslator, DEFAULT_LOCALE, type Locale, type Translator } from '../../i18n';

export interface MailContent {
  subject: string;
  text: string;
  /**
   * Die Bestandteile, aus denen der Text gebaut wurde.
   *
   * Der fertige Text funktioniert allein. Die HTML-Fassung
   * (`lib/auth/mail.ts`) braucht aber die Teile und nicht die
   * Zeichenkette — die URL wieder aus dem Text zu fischen wäre ein regulärer
   * Ausdruck, der beim ersten geänderten Satz danebengreift.
   *
   * Für ein HTML-Layout gilt weiterhin: die Adresse muss LESBAR dastehen,
   * nicht nur hinter einem Knopf. Ein Link, dessen Ziel man nicht sieht, ist
   * die Form, in der Betrugsmails auftreten.
   */
  url: string;
  headline: string;
  /** Der Fließtext ohne Anrede, Link und Signatur. Absätze als Elemente. */
  paragraphs: string[];
  /** Was zu tun ist, wenn es nicht der Empfänger war. Eigener Absatz. */
  disclaimer: string;
  userName: string;
  expiresInSeconds: number;
  /** Damit sich dieselbe Mail in einer anderen Sprache neu bauen lässt (`mailInLocale`). */
  appName: string;
  locale: Locale;
}

interface MailContext {
  /** Anzeigename der Anwendung: "Strix". Steht im Betreff und als Unterschrift. */
  appName: string;
  userName: string;
  url: string;
  /** Gültigkeitsdauer in Sekunden, wird als „eine Stunde" o. ä. ausformuliert. */
  expiresInSeconds: number;
  /** Sprache der Mail. Vorgabe Deutsch. */
  locale?: Locale;
}

function duration(seconds: number, { plural }: Translator): string {
  if (seconds % 3600 === 0) return plural(seconds / 3600, { one: 'eine Stunde', other: '{count} Stunden' });
  return plural(Math.round(seconds / 60), { one: 'eine Minute', other: '{count} Minuten' });
}

/**
 * Der reine Text entsteht aus denselben Bestandteilen, die das Objekt mitgibt.
 * Sonst wiche die HTML-Fassung irgendwann vom Text ab, und welche gilt,
 * entschiede das Mailprogramm des Empfängers.
 */
export function resetPasswordMail(ctx: MailContext): MailContent {
  const translator = createTranslator(ctx.locale ?? DEFAULT_LOCALE);
  const { t } = translator;
  const app = ctx.appName;
  const paragraphs = [
    t('für Ihr Konto bei {app} wurde ein neues Passwort angefordert.', { app }),
    t('Der Link gilt {duration} und lässt sich nur einmal verwenden.', {
      duration: duration(ctx.expiresInSeconds, translator),
    }),
  ];
  const disclaimer = t(
    'Waren Sie das nicht, können Sie diese Nachricht ignorieren. Ihr bisheriges Passwort bleibt dann unverändert gültig. Wenn Sie unsicher sind, wenden Sie sich an den Betreiber dieser Installation.'
  );
  return {
    subject: t('{app}: neues Passwort festlegen', { app }),
    url: ctx.url,
    headline: t('Neues Passwort festlegen'),
    paragraphs,
    disclaimer,
    userName: ctx.userName,
    expiresInSeconds: ctx.expiresInSeconds,
    appName: app,
    locale: translator.locale,
    text: [
      t('Hallo {name},', { name: ctx.userName }),
      '',
      ...paragraphs.flatMap((paragraph) => [paragraph, '']),
      t('Über diesen Link können Sie eines festlegen:'),
      '',
      ctx.url,
      '',
      disclaimer,
      '',
      app,
    ].join('\n'),
  };
}

/** Dieselbe Mail in einer anderen Sprache. Gleiche Sprache: unverändert. */
export function mailInLocale(mail: MailContent, locale: Locale): MailContent {
  if (mail.locale === locale) return mail;
  const { appName, userName, url, expiresInSeconds } = mail;
  return resetPasswordMail({ appName, userName, url, expiresInSeconds, locale });
}
