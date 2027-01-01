/**
 * Wer zugreift — die Frage, die `show stat` nicht beantwortet.
 *
 * Die Zeitreihe in `./stats-parse.ts` weiß, WIE VIEL über einen Dienst lief.
 * Sie weiß nicht, von welchen Adressen, aus welchen Ländern und auf welche
 * Pfade: HAProxy führt darüber keine Zähler. Das steht ausschließlich im
 * Access-Log, eine Zeile je Anfrage.
 *
 * ── Warum auf der Maschine gerechnet wird und nicht hier ──
 *
 * Ein Proxy mit ein paar belebten Seiten schreibt am Tag Millionen Zeilen. Sie
 * ganz in den Node-Prozess zu lesen und dort zu zählen wären Hunderte Megabyte
 * für ein Ergebnis von zwei Kilobyte. Also läuft ein `awk` über die Datei und
 * gibt die fertigen Summen zurück — dieselbe Überlegung wie bei `ss -Hltn` in
 * `./streams.ts`: die Frage dort beantworten, wo die Daten liegen.
 *
 * ── Warum das Fenster über `tail` geht und nicht über das Datum ──
 *
 * Weil nur so vorher feststeht, was der Lauf kostet. Ein Filter „seit gestern"
 * liest die Datei trotzdem ganz und dauert auf einer belebten Maschine
 * beliebig lange; `tail -n` ist eine feste Obergrenze an Arbeit und Speicher.
 * Der Preis ist, dass das Fenster nicht rund ist — und genau deshalb sagt das
 * Ergebnis, welchen Zeitraum es tatsächlich abdeckt (`from`/`to`), statt eine
 * Überschrift zu tragen, die es nicht einlöst.
 *
 * ── Was hier NICHT passiert ──
 *
 * Diese Datei redet mit niemandem. Sie baut Kommandos und liest deren Ausgabe,
 * ohne einen Import außer `../shell` — damit sich jeder Grenzfall prüfen lässt,
 * ohne dass ein Proxy läuft: das leere Log, die Zeile ohne Backend, die
 * IPv6-Adresse mit Port, das Log in einem anderen Format.
 */

import { buildCommand, shellEscape, withEnv } from '../shell';
import { msgid } from '../i18n/translate';

/* ══════════════════════════════════════════════════════════════════════
 * Wo das Log liegt
 * ══════════════════════════════════════════════════════════════════════ */

/**
 * Die Stellen, an denen ein HAProxy-Log liegt.
 *
 * Eine feste Liste und keine Suche über das Dateisystem: `find /var/log` auf
 * einer Maschine mit vielen Diensten ist teuer, und was dabei herauskäme, wäre
 * nicht unbedingt HAProxys Log. Die vier Pfade sind die, die rsyslog- und
 * Distributionspakete anlegen.
 *
 * Der Pfad geht in ein Kommando, das als root läuft. Er kommt deshalb **aus
 * dieser Liste** und nie aus einer Eingabe — dieselbe Bauweise wie die
 * Anbieter-Allow-Liste in `./dns-credentials.ts`.
 */
export const LOG_CANDIDATES = [
  '/var/log/haproxy.log',
  '/var/log/haproxy/haproxy.log',
  '/var/log/haproxy/access.log',
  '/var/log/haproxy/haproxy-traffic.log',
] as const;

export type LogCandidate = (typeof LOG_CANDIDATES)[number];

/** Woraus gelesen wird. `journal` ist der Weg ohne rsyslog. */
export type LogSource =
  | { kind: 'file'; path: LogCandidate }
  | { kind: 'journal' }
  | { kind: 'none' };

/**
 * Welche der Kandidaten es gibt, und ob journald etwas hat.
 *
 * Ein Kommando für beides. `-s` statt `-f`: eine
 * Datei, die es gibt, aber leer ist, ist keine Quelle — sie wäre sonst „null
 * Anfragen" statt „hier steht nichts drin".
 */
export function discoverCommand(): string {
  const checks = LOG_CANDIDATES.map(
    (path) => `if [ -s ${shellEscape(path)} ]; then printf 'file %s\\n' ${shellEscape(path)}; fi`
  ).join('; ');
  // `-n 1` reicht: gefragt ist, ob die Unit überhaupt protokolliert.
  return (
    `${checks}; ` +
    `if command -v journalctl >/dev/null 2>&1 && ` +
    `journalctl -u haproxy -n 1 --no-pager -q 2>/dev/null | grep -q .; then ` +
    `printf 'journal\\n'; fi; true`
  );
}

/**
 * Die erste brauchbare Quelle.
 *
 * Die Reihenfolge ist die der Liste, journald zuletzt: eine Datei lässt sich
 * mit `tail` in fester Zeit anfassen, `journalctl` muss den Ringpuffer
 * durchgehen. Und ein Rückgabewert `none` heißt **unbekannt** und nicht „kein
 * Verkehr" — die Oberfläche sagt dann, dass kein Log gefunden wurde, statt eine
 * Null anzuzeigen.
 */
export function parseDiscovery(stdout: string): LogSource {
  const lines = stdout.split('\n').map((line) => line.trim());
  for (const candidate of LOG_CANDIDATES) {
    if (lines.includes(`file ${candidate}`)) return { kind: 'file', path: candidate };
  }
  if (lines.includes('journal')) return { kind: 'journal' };
  return { kind: 'none' };
}

/* ══════════════════════════════════════════════════════════════════════
 * Die Auswertung
 * ══════════════════════════════════════════════════════════════════════ */

/** Wie viele Zeilen ein Lauf höchstens ansieht. */
const DEFAULT_LINE_LIMIT = 200_000;
const MAX_LINE_LIMIT = 2_000_000;

/**
 * Die letzten `lines` Zeilen des Logs, über die Rotation hinweg: was der eben begonnenen
 * Datei fehlt, kommt vom Ende der vorigen. Zusammen nie mehr als `lines`, und immer am
 * Stück. Je Datei ein eigenes Ende hieße: in der Mitte fehlen Zeilen, und die älteste
 * behauptet trotzdem einen vollständigen Zeitraum.
 *
 * Die vorige bleibt liegen, wenn die Datei schon mit `since` oder früher beginnt.
 */
export function logTail(file: string, lines: number, since?: string): string {
  const path = shellEscape(file);
  const old = shellEscape(`${file}.1`);
  const tail = buildCommand(['tail', '-n', String(lines), '--', file]);
  const older = `n=$(wc -l < ${path} || echo 0); if [ -f ${old} ] && [ "$n" -lt ${lines} ]; then tail -n "$((${lines} - n))" -- ${old}; fi;`;
  const needed = since
    ? `f=$(head -n 1 -- ${path} | cut -d ' ' -f 1); if [[ -z $f || $f > ${shellEscape(since)} ]]; then ${older} fi;`
    : older;
  return `{ ${needed} ${tail}; } 2>/dev/null`;
}

/**
 * Wie `logTail`, aber nur die Zeilen, in denen `needle` steht. `grep` ist dabei ein Vielfaches
 * schneller als awk, und eine einzelne Adresse steht in wenigen Zeilen. Wie viele durchgesehen
 * wurden, weiß danach niemand mehr: das steht in `STRIX_SEEN`.
 *
 * `-a`, weil ein Besucher ein Nullbyte schicken kann und grep die Datei dann für binär hielte.
 */
function logSearch(file: string, lines: number, needle: string): { prepare: string; reader: string } {
  const path = shellEscape(file);
  const old = shellEscape(`${file}.1`);
  const grep = withEnv({ LC_ALL: 'C' }, ['grep', '-a', '-F', '-e', needle]);
  return {
    prepare:
      `n=$(wc -l 2>/dev/null < ${path} || echo 0); o=0; ` +
      `if [ "$n" -gt ${lines} ]; then n=${lines}; elif [ -f ${old} ]; then o=$(wc -l < ${old}); if [ "$o" -gt "$((${lines} - n))" ]; then o=$((${lines} - n)); fi; fi; ` +
      'export STRIX_SEEN=$((n + o)); ',
    reader: `{ if [ "$o" -gt 0 ]; then tail -n "$o" -- ${old} | ${grep}; fi; tail -n "$n" -- ${path} | ${grep}; } 2>/dev/null`,
  };
}

/**
 * Wie viele Adressen und Pfade zurückkommen.
 *
 * Die 3000 sind nicht für die Anzeige — dort stehen fünfzig. Sie sind für die
 * Länder: die Verteilung wird aus diesen Adressen gerechnet, und je mehr davon
 * mitkommen, desto größer der Anteil der Anfragen, den sie abdeckt. Wie groß
 * er tatsächlich ist, sagt die Auswertung selbst (`countryCoverage`), statt
 * eine Verteilung als vollständig auszugeben, die es nicht ist.
 */
const IP_LIMIT = 3000;
const PATH_LIMIT = 100;
const DETAIL_PATHS = 1000;

/**
 * Ein Lauf von awk, mit mawk, wo es das gibt: Debian bringt es mit, und es ist an langen Logs
 * etwa doppelt so schnell wie gawk. Programme bleiben deshalb ohne Erweiterungen von gawk.
 */
export function awkCommand(env: Record<string, string>, args: string[]): string {
  return `a=$(command -v mawk || command -v awk); ${withEnv(env, ['command'])} "$a" ${buildCommand(args)}`;
}

const MARK_IPS = '__STRIX_IPS__';
const MARK_PATHS = '__STRIX_PATHS__';
const MARK_LINES = '__STRIX_LINES__';

/** Wie viele der neuesten Anfragen eine Einzelansicht im Wortlaut mitbringt. */
const DETAIL_ENTRIES = 50;
/** Zu einem Zeitraum mehr: wer 251 Fehler anklickt, will sie sehen. */
const WINDOW_ENTRIES = 500;
/** Bis zu dieser Länge zählt ein Zeitraum je Minute und nicht je Stunde. */
const BY_MINUTE_MS = 3 * 3_600_000;

/**
 * Das awk-Programm.
 *
 * ── Warum die Felder gesucht und nicht gezählt werden ──
 *
 * Vor der eigentlichen Zeile steht ein syslog-Kopf, und der ist nicht überall
 * gleich lang: mal mit Hostname, mal mit Prozess-ID, bei journald ganz anders.
 * Eine feste Feldnummer läse deshalb auf der einen Maschine den Statuscode und
 * auf der nächsten die Bytes. Gesucht wird stattdessen das Feld, das mit `[`
 * anfängt — das Annahmedatum, das es in jeder Fassung von `option httplog`
 * genau einmal gibt. Alles andere hat einen festen Abstand dazu.
 *
 * ── Warum die Adresse von RECHTS getrennt wird ──
 *
 * HAProxy schreibt `%ci:%cp`, und bei IPv6 ist das `2001:db8::1:54321` — die
 * Adresse enthält selbst Doppelpunkte. Von links getrennt käme `2001` heraus.
 * Der Port steht immer am Ende, also wird er dort abgeschnitten.
 *
 * ── Warum Adressen und Pfade in Dateien gehen ──
 *
 * Sortiert wird mit `sort`, nicht in awk: `asort` gibt es nur in gawk. Gerechnet wird mit
 * mawk (`awkCommand`), das für dieselben Zeilen gut die Hälfte der Zeit braucht. Dessen `%d` endet
 * bei 2 GB, Bytes stehen deshalb als `%.0f`.
 *
 * ── Warum die Zeiten geprüft werden ──
 *
 * Eine TCP-Weiterleitung schreibt mit `option tcplog` in dieselbe Datei. Ihre
 * Zeile hat an der Stelle des Statuscodes die Bytes: als Anfrage gezählt, stünde
 * dort „Status 51234". Eine HTTP-Zeile hat fünf Zeiten (vier Schrägstriche),
 * eine TCP-Zeile drei, und der Status ist dreistellig oder `-1`.
 *
 * ── Woher die Stunde kommt ──
 *
 * Vom Kopf der Zeile, den Strix beim Mitschreiben davorsetzt (UTC, ISO), wo es
 * ihn gibt: die Zeit in der eckigen Klammer ist die Ortszeit des
 * HAProxy-Containers, und der läuft ohne `TZ` in UTC, der Browser aber nicht.
 * Die Kurve läge sonst ein oder zwei Stunden daneben. Für Anfang und Ende des
 * Zeitraums wird nach Jahr, Monat, Tag, Stunde verglichen (`sk`): `31/Jan`
 * gegen `01/Feb` als Text vertauschte beide.
 *
 * ── Filter und Einzelansicht ──
 *
 * Die Filter kommen über die Umgebung (`ENVIRON`) und nicht über `-v`: dort löst awk
 * Rückstriche auf, und ein Pfad mit einem darin fände sich selbst nicht. Verglichen wird
 * als Text (`"" ==`), sonst wäre der Pfad `1e1` dasselbe wie `10`. Eine Zeile, in der das
 * Gesuchte nirgends steht, fällt weg, bevor awk sie in Felder zerlegt: das ist fast die ganze
 * Arbeit, und eine einzelne Adresse steht in wenigen Zeilen. Eine Liste von
 * Adressen (ein Land) steht in einer Datei neben den Ergebnissen. `detail` nimmt je Pfad
 * das Ziel dazu und hebt die neuesten Zeilen auf.
 *
 * Enthält bewusst **kein** einfaches Anführungszeichen: es geht als ein
 * Argument durch `shellEscape`, und das ist die Sorte Zeichen, an der eine
 * Kommandozeile aufbricht.
 */
const AWK_PROGRAM = String.raw`
BEGIN {
  tmp = ENVIRON["STRIX_TMP"]
  only = ENVIRON["STRIX_BACKEND"] ""
  part = only ~ /^\(/ ? "" : only
  wantIp = ENVIRON["STRIX_IP"] ""
  wantStatus = ENVIRON["STRIX_STATUS"] ""
  wantMethod = ENVIRON["STRIX_METHOD"] ""
  wantPath = ENVIRON["STRIX_PATH"] ""
  picking = ENVIRON["STRIX_PICK"] == "1"
  detail = ENVIRON["STRIX_DETAIL"] == "1"
  after = ENVIRON["STRIX_AFTER"] ""
  until = ENVIRON["STRIX_UNTIL"] ""
  digits = ENVIRON["STRIX_MINUTES"] == "1" ? 16 : 13
  wantClass = wantStatus ~ /^([2-5]xx|other)$/ ? substr(wantStatus, 1, 1) : ""
  if (picking) while ((getline picked < (tmp "/pick")) > 0) pick[picked] = 1
}
NR == 1 && $1 ~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T/ { printf "G %s\n", $1 }
until != "" {
  stamp = substr($0, 1, 20)
  if (stamp !~ /^[0-9][0-9][0-9][0-9]-/ || stamp <= after) next
  if (stamp > until) exit
}
{
  total++
  if (wantIp != "" && !index($0, wantIp)) next
  if (part != "" && !index($0, part)) next
  if (wantPath != "" && !index($0, wantPath)) next
  ci = 0
  for (i = 1; i <= NF && i <= 14; i++) { if (substr($i, 1, 1) == "[") { ci = i; break } }
  if (ci < 2 || ci + 5 > NF) next

  ip = $(ci - 1)
  sub(/:[0-9]+$/, "", ip)
  if (ip == "" || ip == "-") next
  if (wantIp != "" && ip "" != wantIp) next
  if (picking && !(ip in pick)) next

  be = $(ci + 2)
  sub(/\/.*/, "", be)
  if (be == "" || be == "-") be = "(ohne Backend)"
  if (only != "" && be "" != only) next

  tm = $(ci + 3)
  if (gsub(/\//, "/", tm) != 4) next
  st = $(ci + 4)
  if (st !~ /^(-1|[1-5][0-9][0-9])$/) next
  cls = substr(st, 1, 1)
  if (cls !~ /[2-5]/) cls = "o"
  if (wantClass != "" ? cls != wantClass : (wantStatus != "" && st "" != wantStatus)) next

  method = ""
  path = ""
  n = split($0, q, "\"")
  if (n >= 2) {
    split(q[n - 1], r, " ")
    method = r[1]
    path = r[2]
    # Über HTTP/2 und 3 steht die ganze Adresse da, über HTTP/1.1 nur der Pfad.
    sub(/^https?:\/\/[^\/]*/, "", path)
    sub(/\?.*/, "", path)
  }
  if (wantMethod != "" && method "" != wantMethod) next
  if (wantPath != "" && path "" != wantPath) next

  by = $(ci + 5)
  if (by !~ /^[0-9]+$/) by = 0

  if ($1 ~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:/) {
    when = substr($1, 1, digits)
    sk = when
  } else {
    when = substr($ci, 2, 14)
    sk = substr(when, 8, 4) sprintf("%02d", (index("JanFebMarAprMayJunJulAugSepOctNovDec", substr(when, 4, 3)) + 2) / 3) substr(when, 1, 2) substr(when, 13, 2)
  }
  if (first == "" || sk < firstKey) { first = when; firstKey = sk }
  if (last == "" || sk > lastKey) { last = when; lastKey = sk }

  parsed++
  bytes += by
  split(tm, tt, "/")
  sub(/^[+]/, "", tt[5])
  if (tt[5] ~ /^[0-9]+$/) { took += tt[5]; tookCount++ }
  if (detail) {
    ring[parsed % keep] = $0
    if ($1 ~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T/) { if (seenFirst == "") seenFirst = $1; seenLast = $1 }
  }
  ips[ip]++
  hours[when]++
  codes[st]++

  if (cls == "2") c2[be]++
  else if (cls == "3") c3[be]++
  else if (cls == "4") c4[be]++
  else if (cls == "5") c5[be]++
  else co[be]++

  req[be]++
  beb[be] += by

  if (method != "") methods[method]++
  if (path != "") {
    if (detail) path = be "\t" path
    if (pathCount < 20000 || path in paths) {
      if (!(path in paths)) pathCount++
      paths[path]++
    }
  }
}
END {
  if (ENVIRON["STRIX_SEEN"] != "") total = ENVIRON["STRIX_SEEN"]
  printf "T %d %d %.0f\n", total, parsed, bytes
  if (first != "") printf "F %s\n", first
  if (last != "") printf "L %s\n", last
  printf "D %.0f %d\n", took, tookCount
  if (seenFirst != "") printf "A %s\nZ %s\n", seenFirst, seenLast
  if (detail) for (j = parsed - keep + 1; j <= parsed; j++) if (j > 0) print ring[j % keep] > (tmp "/lines")
  for (k in req) printf "B %d %d %d %d %d %d %.0f %s\n", req[k], c2[k], c3[k], c4[k], c5[k], co[k], beb[k], k
  for (k in codes) printf "S %s %d\n", k, codes[k]
  for (k in methods) printf "M %s %d\n", k, methods[k]
  for (k in hours) printf "H %s %d\n", k, hours[k]
  u = 0
  for (k in ips) { u++; printf "%d %s\n", ips[k], k > (tmp "/ip") }
  printf "U %d\n", u
  p = 0
  for (k in paths) { p++; printf "%d %s\n", paths[k], k > (tmp "/path") }
  printf "P %d\n", p
}
`;

/**
 * Worauf sich eine Auswertung beschränkt. Alles gilt zugleich: Adresse UND Status.
 *
 * Kein Teil davon ist je Programmtext, siehe `AWK_PROGRAM`. Geprüft wird trotzdem
 * (`parseTrafficFilter`): was so nie in einem Log steht, soll keinen Lauf auslösen.
 */
export interface TrafficFilter {
  backend?: string;
  ip?: string;
  /** Zwei Buchstaben, oder `NO_COUNTRY` für Adressen ohne Land. */
  country?: string;
  /** Ein Code, eine Klasse (`4xx`) oder `other`: alles außerhalb von 2xx bis 5xx. */
  status?: string;
  method?: string;
  /** Ohne Abfrageteil, wie in der Rangliste. */
  path?: string;
  /** Ein Zeitraum aus einem Diagramm, siehe `timeFilter`. */
  time?: string;
}

/**
 * Ein Zeitraum in ms, `to` gehört nicht mehr dazu. `rounds`: ein Punkt der Zeitreihe. Die zählt in
 * Runden des Sammlers, und eine Runde meldet, was seit der vorigen war: welche Zeilen des Logs
 * dazugehören, weiß erst die Datenbank. `log`: ein Punkt aus dem Log selbst.
 */
export function timeFilter(source: 'rounds' | 'log', from: number, to: number): string {
  return `${source}/${from}/${to}`;
}

export function readTimeFilter(value: string): { source: 'rounds' | 'log'; from: number; to: number } {
  const [source, from, to] = value.split('/');
  return { source: source === 'rounds' ? 'rounds' : 'log', from: Number(from), to: Number(to) };
}

/** Adressen, zu denen die Tabelle kein Land kennt, etwa die im eigenen Netz. */
export const NO_COUNTRY = 'none';

const FILTER_FORMS: Record<keyof TrafficFilter, RegExp> = {
  backend: /^[^\s/]{1,200}$|^\(ohne Backend\)$/,
  ip: /^[0-9a-fA-F:.]{2,45}$/,
  country: /^(?:[A-Z]{2}|none)$/,
  status: /^(?:-1|[1-5]\d\d|[2-5]xx|other)$/,
  method: /^\S{1,40}$/,
  path: /^\S{1,4000}$/,
  time: /^(?:rounds|log)\/\d{13}\/\d{13}$/,
};

/** Der Filter aus der Adresse der Route. `null`: etwas darin kann es nicht geben. */
export function parseTrafficFilter(params: URLSearchParams): TrafficFilter | null {
  const filter: TrafficFilter = {};
  for (const key of Object.keys(FILTER_FORMS) as (keyof TrafficFilter)[]) {
    const value = params.get(key);
    if (!value) continue;
    if (!FILTER_FORMS[key].test(value)) return null;
    filter[key] = value;
  }
  return filter;
}

export interface AnalyseOptions {
  source: LogSource;
  /** Nur dieses Backend. Leer heißt: alles, und dann ist die Auswertung die
   *  der ganzen Maschine. */
  backend?: string;
  lines?: number;
  /** Weitere Filter. Das Land kennt awk nicht, es kommt als `ips`. */
  filter?: Omit<TrafficFilter, 'backend' | 'country' | 'time'>;
  /** Nur Zeilen nach `after` bis einschließlich `until`, in ms. Gelesen wird dann so weit zurück wie nötig. */
  window?: { after: number; until: number };
  /** Nur diese Adressen. Eine leere Liste heißt: keine. */
  ips?: string[];
  /** Für die Einzelansicht: Pfade mit ihrem Ziel und die neuesten Zeilen dazu. */
  detail?: boolean;
}

/** Der Zeitpunkt, wie Strix ihn vor jede Zeile des Logs schreibt: auf die Sekunde. */
function logStamp(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 19)}Z`;
}

export function byMinute(window: { after: number; until: number }): boolean {
  return window.until - window.after <= BY_MINUTE_MS;
}

/**
 * Das Kommando für einen Auswertungslauf.
 *
 * Die einzigen veränderlichen Teile sind der Pfad (aus `LOG_CANDIDATES`, also
 * einer festen Liste), die Zeilenzahl (auf eine Ganzzahl geklemmt) und die
 * Filter — und die gehen über die Umgebung und nicht in den
 * Programmtext. Zusammengesetzt würde er zu einem Stück awk, das jemand
 * anderes geschrieben hat.
 */
export function analyseCommand(options: AnalyseOptions): string {
  if (options.source.kind === 'none') {
    throw new Error(msgid('Es ist keine Log-Quelle bekannt.'));
  }

  const { filter = {}, ips, window } = options;
  const limit = Math.min(
    MAX_LINE_LIMIT,
    Math.max(1000, Math.floor(options.lines ?? (options.window ? MAX_LINE_LIMIT : DEFAULT_LINE_LIMIT)))
  );

  // Ein Ziel in Klammern ist der Name für „ohne Backend“ und steht so nicht im Log.
  const needle = filter.ip || filter.path || (options.backend?.startsWith('(') ? '' : options.backend);
  const search = needle && !window && options.source.kind === 'file' ? logSearch(options.source.path, limit, needle) : null;
  const reader = search
    ? search.reader
    : options.source.kind === 'file'
      ? logTail(options.source.path, limit, window && logStamp(window.after))
      : `journalctl -u haproxy -n ${limit} --no-pager -q -o cat 2>/dev/null`;

  const awk = awkCommand(
    {
      STRIX_BACKEND: options.backend ?? '',
      STRIX_IP: filter.ip ?? '',
      STRIX_STATUS: filter.status ?? '',
      STRIX_METHOD: filter.method ?? '',
      STRIX_PATH: filter.path ?? '',
      STRIX_PICK: ips ? '1' : '',
      STRIX_DETAIL: options.detail ? '1' : '',
      STRIX_AFTER: window ? logStamp(window.after) : '',
      STRIX_UNTIL: window ? logStamp(window.until) : '',
      STRIX_MINUTES: window && byMinute(window) ? '1' : '',
    },
    ['-v', `keep=${window ? WINDOW_ENTRIES : DETAIL_ENTRIES}`, AWK_PROGRAM]
  );

  // Ein Verzeichnis je Lauf und `trap`, damit auch ein Abbruch nichts liegen
  // lässt. Ohne das sammelten sich auf einer Maschine, die viel ausgewertet
  // wird, Temp-Verzeichnisse an, die niemand mehr zuordnen kann.
  return (
    `d=$(mktemp -d) || exit 1; export STRIX_TMP="$d"; trap "rm -rf \\"$d\\"" EXIT; ` +
    (search?.prepare ?? '') +
    (ips ? `printf '%s\\n' ${shellEscape(ips.join('\n'))} > "$d/pick"; ` : '') +
    `${reader} | { ${awk}; }; ` +
    `printf '%s\\n' ${shellEscape(MARK_IPS)}; ` +
    `sort -rn -k1,1 "$d/ip" 2>/dev/null | head -n ${IP_LIMIT}; ` +
    `printf '%s\\n' ${shellEscape(MARK_PATHS)}; ` +
    `sort -rn -k1,1 "$d/path" 2>/dev/null | head -n ${options.detail ? DETAIL_PATHS : PATH_LIMIT}; ` +
    `printf '%s\\n' ${shellEscape(MARK_LINES)}; ` +
    `cat "$d/lines" 2>/dev/null; ` +
    `true`
  );
}

/* ══════════════════════════════════════════════════════════════════════
 * Die Ausgabe zurücklesen
 * ══════════════════════════════════════════════════════════════════════ */

export interface BackendTraffic {
  backend: string;
  requests: number;
  http2xx: number;
  http3xx: number;
  http4xx: number;
  http5xx: number;
  httpOther: number;
  bytes: number;
}

export interface Counted {
  key: string;
  count: number;
}

export interface AccessLogStats {
  /** Wie viele Zeilen angesehen wurden und wie viele davon lesbar waren. */
  lines: number;
  parsed: number;
  bytes: number;
  /** Der Zeitraum, den die angesehenen Zeilen wirklich abdecken. `null` heißt:
   *  keine lesbare Zeile — dann steht in der Oberfläche kein Zeitraum und keine
   *  erfundene Überschrift. */
  from: string | null;
  to: string | null;
  /** Wie viele verschiedene Adressen im Fenster vorkamen. Exakt, auch wenn
   *  `ips` nur die häufigsten trägt. */
  uniqueIps: number;
  /** Wie viele verschiedene Pfade. Ab 20 000 hört das Zählen auf, siehe awk. */
  uniquePaths: number;
  backends: BackendTraffic[];
  /** Die häufigsten Adressen, absteigend. */
  ips: Counted[];
  paths: Counted[];
  statusCodes: Counted[];
  methods: Counted[];
  /** Anfragen je Stunde, in einem kurzen Zeitraum je Minute, aufsteigend. Der Schlüssel ist ISO. */
  hours: { hour: string; count: number }[];
  /** Mittlere Gesamtdauer in ms. `null`: keine Anfrage trug eine. */
  avgMs: number | null;
  /** Nur mit `detail`: erste und letzte passende Anfrage, wo die Zeile ihren Zeitpunkt trägt. */
  firstSeen: string | null;
  lastSeen: string | null;
  /** Nur mit `detail`: die neuesten passenden Zeilen im Wortlaut, älteste zuerst. */
  rawLines: string[];
  /** Wann die erste gelesene Zeile geschrieben wurde. `null`: sie trägt keinen Zeitpunkt. */
  logStart: string | null;
}

const EMPTY: AccessLogStats = {
  lines: 0,
  parsed: 0,
  bytes: 0,
  from: null,
  to: null,
  uniqueIps: 0,
  uniquePaths: 0,
  backends: [],
  ips: [],
  paths: [],
  statusCodes: [],
  methods: [],
  hours: [],
  avgMs: null,
  firstSeen: null,
  lastSeen: null,
  rawLines: [],
  logStart: null,
};

const MONTHS: Record<string, string> = {
  Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06',
  Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12',
};

/**
 * `06/Feb/2026:12` in `2026-02-06T12:00:00`.
 *
 * Ohne Zeitzone: HAProxy schreibt die Ortszeit der Maschine, und die steht
 * nirgends in der Zeile. Ein angehängtes `Z` behauptete UTC — die Kurve läge
 * dann je nach Jahreszeit ein oder zwei Stunden daneben, und niemand käme
 * darauf, dass das der Grund ist. Der Browser liest den Wert als Ortszeit, und
 * das ist bei einer Flotte in einer Zeitzone die richtige Antwort.
 */
export function toIsoHour(stamp: string): string | null {
  // Aus dem Kopf der Zeile, den Strix schreibt: das ist UTC und sagt es auch.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}$/.test(stamp)) return `${stamp}:00:00Z`;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(stamp)) return `${stamp}:00Z`;
  const match = /^(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2})$/.exec(stamp);
  if (!match) return null;
  const month = MONTHS[match[2]];
  if (!month) return null;
  return `${match[3]}-${month}-${match[1]}T${match[4]}:00:00`;
}

export function parseAnalysis(stdout: string): AccessLogStats {
  const [head = '', rest = ''] = splitOnce(stdout, MARK_IPS);
  const [ipBlock = '', tail = ''] = splitOnce(rest, MARK_PATHS);
  const [pathBlock = '', lineBlock = ''] = splitOnce(tail, MARK_LINES);

  const stats: AccessLogStats = {
    ...EMPTY,
    backends: [],
    ips: [],
    paths: [],
    statusCodes: [],
    methods: [],
    hours: [],
    rawLines: lineBlock.split('\n').filter((line) => line.trim() !== ''),
  };
  const hours: { hour: string; count: number }[] = [];

  for (const line of head.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const tag = trimmed[0];
    const body = trimmed.slice(2);

    if (tag === 'T') {
      const [lines, parsed, bytes] = body.split(' ').map(Number);
      stats.lines = safe(lines);
      stats.parsed = safe(parsed);
      stats.bytes = safe(bytes);
    } else if (tag === 'G') {
      stats.logStart = body.trim();
    } else if (tag === 'F') {
      stats.from = toIsoHour(body.trim());
    } else if (tag === 'L') {
      stats.to = toIsoHour(body.trim());
    } else if (tag === 'D') {
      const [took, count] = body.split(' ').map(Number);
      stats.avgMs = safe(count) > 0 ? safe(took) / count : null;
    } else if (tag === 'A') {
      stats.firstSeen = body.trim();
    } else if (tag === 'Z') {
      stats.lastSeen = body.trim();
    } else if (tag === 'U') {
      stats.uniqueIps = safe(Number(body));
    } else if (tag === 'P') {
      stats.uniquePaths = safe(Number(body));
    } else if (tag === 'B') {
      // Sieben Zahlen, dann der Name — der darf Leerzeichen nicht haben, aber
      // von rechts zu lesen kostet nichts und hält auch das aus.
      const cells = body.split(' ');
      if (cells.length < 8) continue;
      const numbers = cells.slice(0, 7).map(Number);
      stats.backends.push({
        backend: cells.slice(7).join(' '),
        requests: safe(numbers[0]),
        http2xx: safe(numbers[1]),
        http3xx: safe(numbers[2]),
        http4xx: safe(numbers[3]),
        http5xx: safe(numbers[4]),
        httpOther: safe(numbers[5]),
        bytes: safe(numbers[6]),
      });
    } else if (tag === 'S' || tag === 'M') {
      const cut = body.lastIndexOf(' ');
      if (cut < 0) continue;
      const entry = { key: body.slice(0, cut), count: safe(Number(body.slice(cut + 1))) };
      (tag === 'S' ? stats.statusCodes : stats.methods).push(entry);
    } else if (tag === 'H') {
      const cut = body.lastIndexOf(' ');
      if (cut < 0) continue;
      const hour = toIsoHour(body.slice(0, cut));
      if (hour) hours.push({ hour, count: safe(Number(body.slice(cut + 1))) });
    }
  }

  stats.ips = parseCounted(ipBlock);
  stats.paths = parseCounted(pathBlock);
  stats.backends.sort((a, b) => b.requests - a.requests);
  stats.statusCodes.sort((a, b) => b.count - a.count);
  stats.methods.sort((a, b) => b.count - a.count);
  hours.sort((a, b) => a.hour.localeCompare(b.hour));
  stats.hours = hours;

  return stats;
}

/** Zeilen der Form `<Anzahl> <Schlüssel>`, schon sortiert von `sort -rn`. */
function parseCounted(block: string): Counted[] {
  const out: Counted[] = [];
  for (const line of block.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const cut = trimmed.indexOf(' ');
    if (cut < 1) continue;
    const count = Number(trimmed.slice(0, cut));
    const key = trimmed.slice(cut + 1);
    if (!Number.isFinite(count) || !key) continue;
    out.push({ key, count });
  }
  return out;
}

/** Die Marke zählt nur auf eigener Zeile: ein Besucher kann sie in einen Pfad schreiben. */
function splitOnce(text: string, marker: string): [string, string] {
  const at = `\n${text}\n`.indexOf(`\n${marker}\n`);
  if (at < 0) return [text, ''];
  return [text.slice(0, at), text.slice(at + marker.length + 1)];
}

function safe(value: number): number {
  return Number.isFinite(value) && value >= 0 ? value : 0;
}
