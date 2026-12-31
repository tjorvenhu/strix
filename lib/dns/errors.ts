/**
 * Der Anbieter war nicht zu erreichen: keine Verbindung, keine Antwort in der
 * Frist, eine Ratengrenze oder eine Störung bei ihm. Eine eigene Klasse, weil es
 * der eine Fehler ist, der nichts über die Zugangsdaten sagt. Sie werden dann
 * trotzdem abgelegt (`access-check.ts`), statt als abgelehnt zu gelten.
 */

import { ApiError } from '../api';

export class DnsUnreachableError extends ApiError {}
