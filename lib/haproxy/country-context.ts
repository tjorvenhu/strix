import { getClientIP } from '../audit';
import { lookupCountry } from '../geoip/format';
import { knownCountries } from '../geoip/networks';
import { geoipTable } from '../geoip/store';
import type { Caller } from './protection-guard';

/** Was eine Länderregel zur Auswahl braucht: die Länder der GeoIP-Tabelle, und wen sie beim Aufrufer träfe. */
export interface CountryContext {
  /** Leer heißt: es gibt keine Tabelle. */
  countries: string[];
  client: Caller;
}

export async function countryContext(request: Request): Promise<CountryContext> {
  const table = await geoipTable();
  const ip = getClientIP(request);
  return { countries: table ? knownCountries(table) : [], client: { ip, country: lookupCountry(table, ip) } };
}
