import type { CountryRule } from '@/lib/haproxy/countries';

/** Eine Länderregel im Formular: die Art bleibt stehen, auch wenn noch kein Land gewählt ist. */
export interface CountryDraft {
  mode: 'all' | 'block' | 'allow';
  codes: string[];
}

export const NO_COUNTRY_DRAFT: CountryDraft = { mode: 'all', codes: [] };

export function countryDraft(rule: CountryRule | null | undefined): CountryDraft {
  if (rule?.allowedCountries.length) return { mode: 'allow', codes: [...rule.allowedCountries] };
  if (rule?.blockedCountries.length) return { mode: 'block', codes: [...rule.blockedCountries] };
  return NO_COUNTRY_DRAFT;
}

export function countryRule({ mode, codes }: CountryDraft): CountryRule {
  return { blockedCountries: mode === 'block' ? codes : [], allowedCountries: mode === 'allow' ? codes : [] };
}
